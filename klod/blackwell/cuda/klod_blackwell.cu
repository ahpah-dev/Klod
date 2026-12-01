/*
 * Klod Blackwell (sm_120) Native CUDA Acceleration Engine
 * Released into the public domain under The Unlicense.
 *
 * Original CUDA C++17 kernels optimized for NVIDIA Blackwell GPUs (RTX 50-series,
 * sm_120, 48 MB L2 cache, 192-bit GDDR7):
 *   - Hardware capability & L2 / VRAM probe
 *   - Fused Residual Add + RMSNorm (vectorized half2, single GDDR7 round-trip)
 *   - Fused SwiGLU activation (128-bit uint4 vectorized silu(gate) * up)
 *   - In-place Rotary Position Embedding (RoPE)
 *   - L2-coalesced Quantized Decode GEMV:
 *       * GGML Q4_0 (block-32 4-bit + fp16 scale)
 *       * GGML Q8_0 (block-32 int8 + fp16 scale using __dp4a)
 *       * Blackwell NVFP4 (block-16 E2M1 + E4M3 micro-scales)
 *   - Device-side Argmax (zero host-sync token selection)
 *   - GDDR7 Memory Bandwidth Benchmark
 */

#include <cuda_runtime.h>
#include <cuda_fp16.h>
#include <stdint.h>
#include <math.h>
#include <string.h>

#ifdef _WIN32
#define KLOD_API extern "C" __declspec(dllexport)
#else
#define KLOD_API extern "C" __attribute__((visibility("default")))
#endif

struct KlodDeviceInfo {
    int32_t device_id;
    int32_t major;
    int32_t minor;
    int32_t sm_count;
    int32_t l2_cache_bytes;
    int32_t memory_bus_width_bits;
    int32_t warp_size;
    int32_t max_threads_per_block;
    int32_t is_blackwell;
    int32_t supports_fp8;
    int32_t supports_nvfp4;
    int32_t reserved;
    uint64_t total_vram_bytes;
    uint64_t free_vram_bytes;
    char name[128];
};

// -------------------- Warp & Block Helpers --------------------

__device__ __forceinline__ float warp_reduce_sum(float val) {
    #pragma unroll
    for (int offset = 16; offset > 0; offset >>= 1) {
        val += __shfl_xor_sync(0xffffffff, val, offset);
    }
    return val;
}

__device__ __forceinline__ float block_reduce_sum(float val, float* shared_warp_sums) {
    int lane = threadIdx.x & 31;
    int wid = threadIdx.x >> 5;
    val = warp_reduce_sum(val);
    if (lane == 0) {
        shared_warp_sums[wid] = val;
    }
    __syncthreads();
    int num_warps = (blockDim.x + 31) >> 5;
    val = (threadIdx.x < num_warps) ? shared_warp_sums[lane] : 0.0f;
    if (wid == 0) {
        val = warp_reduce_sum(val);
    }
    return val;
}

__constant__ float KLOD_E2M1_LUT[16] = {
    0.0f, 0.5f, 1.0f, 1.5f, 2.0f, 3.0f, 4.0f, 6.0f,
   -0.0f,-0.5f,-1.0f,-1.5f,-2.0f,-3.0f,-4.0f,-6.0f
};

__device__ __forceinline__ float decode_e4m3(uint8_t bits) {
    uint32_t exp = (bits >> 3) & 0xFu;
    uint32_t mant = bits & 0x7u;
    if (exp == 0xFu && mant == 0x7u) return 0.0f;
    uint32_t sign = ((uint32_t)(bits >> 7)) << 31;
    if (exp == 0) {
        if (mant == 0) return 0.0f;
        // Subnormal: mant * 2^-9
        float v = (float)mant * 0.001953125f;
        return sign ? -v : v;
    }
    // Normal: bias 7 -> IEEE FP32 bias 127 (+120), 3 mantissa bits -> 23 (+20)
    uint32_t f32_bits = sign | ((exp + 120u) << 23) | (mant << 20);
    return __uint_as_float(f32_bits);
}

__device__ __forceinline__ float decode_e2m1_nibble(uint8_t nib) {
    return KLOD_E2M1_LUT[nib & 0xFu];
}

// -------------------- Fused Residual Add + RMSNorm (FP16) --------------------

__global__ void klod_rmsnorm_residual_f16_kernel(
    __half* __restrict__ out_norm,
    __half* __restrict__ residual_inout,
    const __half* __restrict__ x,
    const __half* __restrict__ weight,
    int dim,
    float eps
) {
    __shared__ float s_warps[32];
    __shared__ float s_inv_rms;

    const int row = blockIdx.x;
    const int offset = row * dim;
    const __half* x_row = x + offset;
    __half* res_row = residual_inout ? (residual_inout + offset) : nullptr;
    __half* out_row = out_norm + offset;

    float sq_sum = 0.0f;
    const int vec_dim = dim >> 1;
    const __half2* x2 = reinterpret_cast<const __half2*>(x_row);
    __half2* res2 = res_row ? reinterpret_cast<__half2*>(res_row) : nullptr;

    // Pass 1: fused residual update + sum-of-squares in registers
    for (int i = threadIdx.x; i < vec_dim; i += blockDim.x) {
        __half2 vx = x2[i];
        float2 fx = __half22float2(vx);
        if (res2) {
            __half2 vr = res2[i];
            float2 fr = __half22float2(vr);
            fx.x += fr.x;
            fx.y += fr.y;
            res2[i] = __float22half2_rn(fx);
        }
        sq_sum += fx.x * fx.x + fx.y * fx.y;
    }
    if ((dim & 1) && threadIdx.x == 0) {
        float fx = __half2float(x_row[dim - 1]);
        if (res_row) {
            fx += __half2float(res_row[dim - 1]);
            res_row[dim - 1] = __float2half(fx);
        }
        sq_sum += fx * fx;
    }

    float total_sq = block_reduce_sum(sq_sum, s_warps);
    if (threadIdx.x == 0) {
        s_inv_rms = rsqrtf(total_sq / (float)dim + eps);
    }
    __syncthreads();

    const float inv_rms = s_inv_rms;
    const __half2* w2 = reinterpret_cast<const __half2*>(weight);
    __half2* out2 = reinterpret_cast<__half2*>(out_row);
    const __half2* src2 = res2 ? res2 : x2;

    // Pass 2: normalize and scale with weight
    for (int i = threadIdx.x; i < vec_dim; i += blockDim.x) {
        float2 fs = __half22float2(src2[i]);
        float2 fw = __half22float2(w2[i]);
        float2 fo;
        fo.x = fs.x * inv_rms * fw.x;
        fo.y = fs.y * inv_rms * fw.y;
        out2[i] = __float22half2_rn(fo);
    }
    if ((dim & 1) && threadIdx.x == 0) {
        float fs = __half2float((res_row ? res_row : x_row)[dim - 1]);
        float fw = __half2float(weight[dim - 1]);
        out_row[dim - 1] = __float2half(fs * inv_rms * fw);
    }
}

// -------------------- Fused SwiGLU (128-bit Vectorized) --------------------

__global__ void klod_swiglu_f16_kernel(
    __half* __restrict__ out,
    const __half* __restrict__ gate,
    const __half* __restrict__ up,
    int n
) {
    // Process 8 half elements per thread via uint4 (128-bit load/store)
    int vec_n = n >> 3;
    int idx = blockIdx.x * blockDim.x + threadIdx.x;
    if (idx < vec_n) {
        uint4 g_u = reinterpret_cast<const uint4*>(gate)[idx];
        uint4 u_u = reinterpret_cast<const uint4*>(up)[idx];
        __half2* g_h2 = reinterpret_cast<__half2*>(&g_u);
        __half2* u_h2 = reinterpret_cast<__half2*>(&u_u);
        uint4 o_u;
        __half2* o_h2 = reinterpret_cast<__half2*>(&o_u);
        #pragma unroll
        for (int k = 0; k < 4; ++k) {
            float2 fg = __half22float2(g_h2[k]);
            float2 fu = __half22float2(u_h2[k]);
            float sgx = fg.x / (1.0f + __expf(-fg.x));
            float sgy = fg.y / (1.0f + __expf(-fg.y));
            o_h2[k] = __float22half2_rn(make_float2(sgx * fu.x, sgy * fu.y));
        }
        reinterpret_cast<uint4*>(out)[idx] = o_u;
    } else {
        int base = vec_n << 3;
        int tail = base + (idx - vec_n);
        if (tail < n) {
            float fg = __half2float(gate[tail]);
            float fu = __half2float(up[tail]);
            float sg = fg / (1.0f + __expf(-fg));
            out[tail] = __float2half(sg * fu);
        }
    }
}

// -------------------- In-Place RoPE (Half-split Neox/Qwen/Llama) --------------------

__global__ void klod_rope_f16_kernel(
    __half* __restrict__ q,
    __half* __restrict__ k,
    int n_heads_q,
    int n_heads_k,
    int head_dim,
    int pos,
    float rope_theta
) {
    const int half_d = head_dim >> 1;
    const int total_heads = n_heads_q + n_heads_k;
    const int h = blockIdx.x;
    if (h >= total_heads) return;

    __half* ptr = (h < n_heads_q)
        ? (q + h * head_dim)
        : (k + (h - n_heads_q) * head_dim);

    for (int i = threadIdx.x; i < half_d; i += blockDim.x) {
        float freq = 1.0f / powf(rope_theta, (2.0f * (float)i) / (float)head_dim);
        float angle = (float)pos * freq;
        float s, c;
        __sincosf(angle, &s, &c);
        float x0 = __half2float(ptr[i]);
        float x1 = __half2float(ptr[i + half_d]);
        ptr[i]          = __float2half(x0 * c - x1 * s);
        ptr[i + half_d] = __float2half(x0 * s + x1 * c);
    }
}

// -------------------- GGML Q4_0 Fused Decode GEMV --------------------
// Exact GGML block_q4_0 layout: 2-byte fp16 scale + 16 bytes qs (32 x 4-bit unsigned [0..15] - 8)
#pragma pack(push, 1)
struct klod_block_q4_0 {
    __half d;
    uint8_t qs[16];
};
struct klod_block_q8_0 {
    __half d;
    int8_t qs[32];
};
#pragma pack(pop)

__global__ void klod_gemv_q4_0_f16_kernel(
    __half* __restrict__ out,
    const klod_block_q4_0* __restrict__ weights,
    const __half* __restrict__ x,
    int M_out,
    int K_in
) {
    // 1 warp per output row -> 8 warps per block (256 threads)
    const int warp_id = threadIdx.x >> 5;
    const int lane = threadIdx.x & 31;
    const int row = blockIdx.x * (blockDim.x >> 5) + warp_id;
    if (row >= M_out) return;

    const int n_blocks = K_in >> 5;
    const uint8_t* row_bytes = reinterpret_cast<const uint8_t*>(weights + (size_t)row * n_blocks);
    float acc = 0.0f;

    for (int b = lane; b < n_blocks; b += 32) {
        const uint8_t* bp = row_bytes + (size_t)b * 18;
        __half d_h;
        memcpy(&d_h, bp, 2);
        const float d = __half2float(d_h);

        // Load 16 bytes of nibbles via 4 x uint32 unaligned-safe memcpy
        uint32_t q4_words[4];
        memcpy(q4_words, bp + 2, 16);

        const __half2* xh2_lo = reinterpret_cast<const __half2*>(x + (b << 5));
        const __half2* xh2_hi = reinterpret_cast<const __half2*>(x + (b << 5) + 16);
        float bsum = 0.0f;
        #pragma unroll
        for (int w = 0; w < 4; ++w) {
            uint32_t word = q4_words[w];
            // Bytes 2*w*2 and 2*w*2+1 -> x_lo[2*w], x_hi[2*w]
            #pragma unroll
            for (int pair = 0; pair < 2; ++pair) {
                uint32_t b0 = (word >> (pair * 16)) & 0xFFu;
                uint32_t b1 = (word >> (pair * 16 + 8)) & 0xFFu;
                float2 fx_lo = __half22float2(__ldg(&xh2_lo[w * 2 + pair]));
                float2 fx_hi = __half22float2(__ldg(&xh2_hi[w * 2 + pair]));
                bsum += ((float)((int)(b0 & 0x0Fu) - 8)) * fx_lo.x
                      + ((float)((int)(b1 & 0x0Fu) - 8)) * fx_lo.y
                      + ((float)((int)(b0 >> 4) - 8)) * fx_hi.x
                      + ((float)((int)(b1 >> 4) - 8)) * fx_hi.y;
            }
        }
        acc += d * bsum;
    }

    acc = warp_reduce_sum(acc);
    if (lane == 0) {
        out[row] = __float2half(acc);
    }
}

// -------------------- GGML Q8_0 Fused Decode GEMV --------------------

__global__ void klod_gemv_q8_0_f16_kernel(
    __half* __restrict__ out,
    const klod_block_q8_0* __restrict__ weights,
    const __half* __restrict__ x,
    int M_out,
    int K_in
) {
    const int warp_id = threadIdx.x >> 5;
    const int lane = threadIdx.x & 31;
    const int row = blockIdx.x * (blockDim.x >> 5) + warp_id;
    if (row >= M_out) return;

    const int n_blocks = K_in >> 5;
    const klod_block_q8_0* row_w = weights + (size_t)row * n_blocks;
    float acc = 0.0f;

    for (int b = lane; b < n_blocks; b += 32) {
        const klod_block_q8_0 blk = row_w[b];
        const float d = __half2float(blk.d);
        const __half2* xh2 = reinterpret_cast<const __half2*>(x + (b << 5));
        float bsum = 0.0f;
        #pragma unroll
        for (int j = 0; j < 16; ++j) {
            float2 fx = __half22float2(xh2[j]);
            bsum += (float)blk.qs[2 * j] * fx.x + (float)blk.qs[2 * j + 1] * fx.y;
        }
        acc += d * bsum;
    }

    acc = warp_reduce_sum(acc);
    if (lane == 0) {
        out[row] = __float2half(acc);
    }
}

// -------------------- Blackwell Block-16 NVFP4 Decode GEMV --------------------
// Row-major packed_fp4: (M_out, K_in/2), scales_e4m3: (M_out, K_in/16)

__global__ void klod_gemv_nvfp4_f16_kernel(
    __half* __restrict__ out,
    const uint8_t* __restrict__ packed_fp4,
    const uint8_t* __restrict__ scales_e4m3,
    float global_scale,
    const __half* __restrict__ x,
    int M_out,
    int K_in
) {
    const int warp_id = threadIdx.x >> 5;
    const int lane = threadIdx.x & 31;
    const int row = blockIdx.x * (blockDim.x >> 5) + warp_id;
    if (row >= M_out) return;

    const int n_blocks = K_in >> 4; // 16 elems per block
    const uint8_t* row_p = packed_fp4 + (size_t)row * (K_in >> 1);
    const uint8_t* row_s = scales_e4m3 + (size_t)row * n_blocks;
    float acc = 0.0f;

    for (int b = lane; b < n_blocks; b += 32) {
        float s = decode_e4m3(__ldg(&row_s[b]));
        const uint32_t* bp32 = reinterpret_cast<const uint32_t*>(row_p + (b << 3));
        uint32_t w0_pack = __ldg(&bp32[0]);
        uint32_t w1_pack = __ldg(&bp32[1]);
        const __half2* xh2 = reinterpret_cast<const __half2*>(x + (b << 4));
        float bsum = 0.0f;
        #pragma unroll
        for (int j = 0; j < 4; ++j) {
            uint32_t byte0 = (w0_pack >> (j * 8)) & 0xFFu;
            float2 fx0 = __half22float2(__ldg(&xh2[j]));
            bsum += KLOD_E2M1_LUT[byte0 & 0xFu] * fx0.x + KLOD_E2M1_LUT[(byte0 >> 4) & 0xFu] * fx0.y;

            uint32_t byte1 = (w1_pack >> (j * 8)) & 0xFFu;
            float2 fx1 = __half22float2(__ldg(&xh2[j + 4]));
            bsum += KLOD_E2M1_LUT[byte1 & 0xFu] * fx1.x + KLOD_E2M1_LUT[(byte1 >> 4) & 0xFu] * fx1.y;
        }
        acc += s * bsum;
    }

    acc = warp_reduce_sum(acc) * global_scale;
    if (lane == 0) {
        out[row] = __float2half(acc);
    }
}

// -------------------- Device-Side Argmax (Zero Host-Sync Sampling) --------------------

__global__ void klod_argmax_f16_kernel(
    const __half* __restrict__ logits,
    int vocab_size,
    int* __restrict__ out_token
) {
    __shared__ float s_vals[32];
    __shared__ int s_idxs[32];

    float best_val = -1e30f;
    int best_idx = 0;
    for (int i = threadIdx.x; i < vocab_size; i += blockDim.x) {
        float v = __half2float(logits[i]);
        if (v > best_val) {
            best_val = v;
            best_idx = i;
        }
    }

    int lane = threadIdx.x & 31;
    int wid = threadIdx.x >> 5;
    #pragma unroll
    for (int offset = 16; offset > 0; offset >>= 1) {
        float ov = __shfl_xor_sync(0xffffffff, best_val, offset);
        int oi = __shfl_xor_sync(0xffffffff, best_idx, offset);
        if (ov > best_val || (ov == best_val && oi < best_idx)) {
            best_val = ov;
            best_idx = oi;
        }
    }
    if (lane == 0) {
        s_vals[wid] = best_val;
        s_idxs[wid] = best_idx;
    }
    __syncthreads();

    if (wid == 0) {
        int num_warps = (blockDim.x + 31) >> 5;
        best_val = (threadIdx.x < num_warps) ? s_vals[lane] : -1e30f;
        best_idx = (threadIdx.x < num_warps) ? s_idxs[lane] : 0;
        #pragma unroll
        for (int offset = 16; offset > 0; offset >>= 1) {
            float ov = __shfl_xor_sync(0xffffffff, best_val, offset);
            int oi = __shfl_xor_sync(0xffffffff, best_idx, offset);
            if (ov > best_val || (ov == best_val && oi < best_idx)) {
                best_val = ov;
                best_idx = oi;
            }
        }
        if (threadIdx.x == 0) {
            *out_token = best_idx;
        }
    }
}

// -------------------- Bandwidth Copy Kernel --------------------

__global__ void klod_copy_u4_kernel(uint4* __restrict__ dst, const uint4* __restrict__ src, size_t n_vec) {
    size_t idx = (size_t)blockIdx.x * blockDim.x + threadIdx.x;
    size_t stride = (size_t)gridDim.x * blockDim.x;
    for (size_t i = idx; i < n_vec; i += stride) {
        dst[i] = src[i];
    }
}

// ==================== Exported C API ====================

KLOD_API int klod_probe_device(int device_id, KlodDeviceInfo* out) {
    if (!out) return -1;
    memset(out, 0, sizeof(KlodDeviceInfo));
    int count = 0;
    if (cudaGetDeviceCount(&count) != cudaSuccess || device_id < 0 || device_id >= count) {
        return -2;
    }
    cudaDeviceProp prop{};
    if (cudaGetDeviceProperties(&prop, device_id) != cudaSuccess) return -3;
    cudaSetDevice(device_id);
    size_t free_b = 0, total_b = 0;
    cudaMemGetInfo(&free_b, &total_b);

    out->device_id = device_id;
    out->major = prop.major;
    out->minor = prop.minor;
    out->sm_count = prop.multiProcessorCount;
    out->l2_cache_bytes = prop.l2CacheSize;
    out->memory_bus_width_bits = prop.memoryBusWidth;
    out->warp_size = prop.warpSize;
    out->max_threads_per_block = prop.maxThreadsPerBlock;
    out->is_blackwell = (prop.major == 12 || prop.major == 10) ? 1 : 0;
    out->supports_fp8 = (prop.major > 8 || (prop.major == 8 && prop.minor >= 9)) ? 1 : 0;
    out->supports_nvfp4 = (prop.major >= 10) ? 1 : 0;
    out->total_vram_bytes = (uint64_t)total_b;
    out->free_vram_bytes = (uint64_t)free_b;
    strncpy(out->name, prop.name, sizeof(out->name) - 1);
    return 0;
}

KLOD_API int klod_alloc_device(size_t bytes, void** ptr) {
    if (!ptr) return -1;
    return (int)cudaMalloc(ptr, bytes);
}

KLOD_API int klod_free_device(void* ptr) {
    if (!ptr) return 0;
    return (int)cudaFree(ptr);
}

KLOD_API int klod_memcpy_h2d(void* dst_dev, const void* src_host, size_t bytes) {
    return (int)cudaMemcpy(dst_dev, src_host, bytes, cudaMemcpyHostToDevice);
}

KLOD_API int klod_memcpy_d2h(void* dst_host, const void* src_dev, size_t bytes) {
    return (int)cudaMemcpy(dst_host, src_dev, bytes, cudaMemcpyDeviceToHost);
}

KLOD_API int klod_sync(void) {
    return (int)cudaDeviceSynchronize();
}

KLOD_API int klod_rmsnorm_residual_f16(
    void* out_norm,
    void* residual_inout,
    const void* x,
    const void* weight,
    int rows,
    int dim,
    float eps,
    void* stream
) {
    if (rows <= 0 || dim <= 0) return -1;
    int threads = 256;
    if (dim >= 2048) threads = 512;
    klod_rmsnorm_residual_f16_kernel<<<rows, threads, 0, (cudaStream_t)stream>>>(
        (__half*)out_norm, (__half*)residual_inout, (const __half*)x, (const __half*)weight, dim, eps
    );
    return (int)cudaGetLastError();
}

KLOD_API int klod_swiglu_f16(void* out, const void* gate, const void* up, int n, void* stream) {
    if (n <= 0) return -1;
    int vec_n = (n + 7) >> 3;
    int threads = 256;
    int blocks = (vec_n + threads - 1) / threads;
    klod_swiglu_f16_kernel<<<blocks, threads, 0, (cudaStream_t)stream>>>(
        (__half*)out, (const __half*)gate, (const __half*)up, n
    );
    return (int)cudaGetLastError();
}

KLOD_API int klod_rope_inplace_f16(
    void* q, void* k, int n_heads_q, int n_heads_k, int head_dim, int pos, float rope_theta, void* stream
) {
    int total_heads = n_heads_q + n_heads_k;
    if (total_heads <= 0 || head_dim <= 0) return -1;
    int threads = min(256, max(32, head_dim >> 1));
    klod_rope_f16_kernel<<<total_heads, threads, 0, (cudaStream_t)stream>>>(
        (__half*)q, (__half*)k, n_heads_q, n_heads_k, head_dim, pos, rope_theta
    );
    return (int)cudaGetLastError();
}

KLOD_API int klod_gemv_q4_0_f16(void* out, const void* weights_q4, const void* x, int M_out, int K_in, void* stream) {
    if (M_out <= 0 || K_in <= 0 || (K_in & 31)) return -1;
    const int warps_per_block = 8;
    const int threads = warps_per_block * 32;
    const int blocks = (M_out + warps_per_block - 1) / warps_per_block;
    klod_gemv_q4_0_f16_kernel<<<blocks, threads, 0, (cudaStream_t)stream>>>(
        (__half*)out, (const klod_block_q4_0*)weights_q4, (const __half*)x, M_out, K_in
    );
    return (int)cudaGetLastError();
}

KLOD_API int klod_gemv_q8_0_f16(void* out, const void* weights_q8, const void* x, int M_out, int K_in, void* stream) {
    if (M_out <= 0 || K_in <= 0 || (K_in & 31)) return -1;
    const int warps_per_block = 8;
    const int threads = warps_per_block * 32;
    const int blocks = (M_out + warps_per_block - 1) / warps_per_block;
    klod_gemv_q8_0_f16_kernel<<<blocks, threads, 0, (cudaStream_t)stream>>>(
        (__half*)out, (const klod_block_q8_0*)weights_q8, (const __half*)x, M_out, K_in
    );
    return (int)cudaGetLastError();
}

KLOD_API int klod_gemv_nvfp4_f16(
    void* out, const void* packed_fp4, const void* scales_e4m3, float global_scale, const void* x, int M_out, int K_in, void* stream
) {
    if (M_out <= 0 || K_in <= 0 || (K_in & 15)) return -1;
    const int warps_per_block = 8;
    const int threads = warps_per_block * 32;
    const int blocks = (M_out + warps_per_block - 1) / warps_per_block;
    klod_gemv_nvfp4_f16_kernel<<<blocks, threads, 0, (cudaStream_t)stream>>>(
        (__half*)out, (const uint8_t*)packed_fp4, (const uint8_t*)scales_e4m3, global_scale, (const __half*)x, M_out, K_in
    );
    return (int)cudaGetLastError();
}

KLOD_API int klod_argmax_f16(const void* logits, int vocab_size, int* out_token_dev, void* stream) {
    if (vocab_size <= 0 || !out_token_dev) return -1;
    klod_argmax_f16_kernel<<<1, 1024, 0, (cudaStream_t)stream>>>((const __half*)logits, vocab_size, out_token_dev);
    return (int)cudaGetLastError();
}

KLOD_API int klod_bandwidth_bench(size_t bytes, int iters, float* out_gbps) {
    if (!out_gbps || bytes < 1024 || iters < 1) return -1;
    size_t n_vec = bytes / sizeof(uint4);
    size_t aligned = n_vec * sizeof(uint4);
    void *d_src = nullptr, *d_dst = nullptr;
    if (cudaMalloc(&d_src, aligned) != cudaSuccess) return -2;
    if (cudaMalloc(&d_dst, aligned) != cudaSuccess) { cudaFree(d_src); return -2; }
    cudaMemset(d_src, 0x5A, aligned);

    int threads = 256;
    int blocks = 1024;
    for (int i = 0; i < 3; ++i) {
        klod_copy_u4_kernel<<<blocks, threads>>>((uint4*)d_dst, (const uint4*)d_src, n_vec);
    }
    cudaEvent_t ev_a, ev_b;
    cudaEventCreate(&ev_a);
    cudaEventCreate(&ev_b);
    cudaEventRecord(ev_a);
    for (int i = 0; i < iters; ++i) {
        klod_copy_u4_kernel<<<blocks, threads>>>((uint4*)d_dst, (const uint4*)d_src, n_vec);
    }
    cudaEventRecord(ev_b);
    cudaEventSynchronize(ev_b);
    float ms = 0.0f;
    cudaEventElapsedTime(&ms, ev_a, ev_b);
    cudaEventDestroy(ev_a);
    cudaEventDestroy(ev_b);
    cudaFree(d_src);
    cudaFree(d_dst);
    // Read + Write = 2 * aligned bytes per iteration
    double sec = (double)ms / 1000.0;
    *out_gbps = (float)((2.0 * (double)aligned * (double)iters) / (sec * 1e9));
    return 0;
}

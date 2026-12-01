# Klod

**Klod** is a free, open-source, public-domain (**The Unlicense**) local AI application replicating the **Claude** interface and complete feature set — paired with a **native NVIDIA Blackwell (`sm_120`) CUDA acceleration engine** tuned for 12 GB GPUs (e.g., RTX 5070) and **automatic Multi-Token Prediction (MTP)** for every model that supports it.

---

## Features

### 1. Authentic Claude Interface & Dynamic Greetings
- **Exact Claude Layout & Warm Visual System**: Clean `#FFFFFF` workspace and `#F7F6F2` sidebar (plus Warm Obsidian dark mode `#21201E` and System Auto), terracotta starburst (`#D97757`), editorial serif/sans/mono typography options, collapsible slim icon rail (`Ctrl+B`), and sub-composer `Project`, `Model + Effort`, and `Acceleration Mode` selectors.
- **Researched Rotating Greeting Engine**: Cycles dynamically by time of day, day of week, beverage style (`Coffee` / `Tea` / `All`), and optional first-name personalization — featuring *"Let's noodle"*, *"Coffee and Klod time"*, *"Good morning"*, *"Good afternoon"*, *"Good evening"*, *"Moonlit chat?"*, *"Hello, night owl"*, *"Back at it"*, and more. Click the starburst anytime to spin.
- **Recent Artifacts Strip**: Quick 3-card preview gallery directly on the new-chat home screen (`View all` opens the full searchable Artifacts gallery).

### 2. Native Blackwell (`sm_120`) Acceleration Engine + Auto-MTP
- **Original CUDA C++17 `sm_120` Kernels (`klod/blackwell/cuda/klod_blackwell.cu`)**: Compiles directly with CUDA 13 + MSVC/GCC into `klod_blackwell.dll` (`libklod_blackwell.so`):
  - Fused Residual Add + RMSNorm (`half2`, single GDDR7 round-trip)
  - Fused 128-bit (`uint4`) SwiGLU activation
  - In-place Half-Split RoPE
  - L2-coalesced Quantized Decode GEMV for GGML `Q4_0`, `Q8_0`, and Blackwell block-16 `NVFP4` (`E2M1` + `E4M3` scales)
  - Zero-host-sync device argmax & live GDDR7 memory bandwidth benchmark (`klod.py bench`)
- **Automatic MTP (Multi-Token Prediction)**: Zero-weight-read GGUF v2/v3 & Safetensors inspector automatically detects `{arch}.nextn_predict_layers`, `.nextn.` tensors, `mtp_num_hidden_layers`, or companion `mtp-*.gguf` sidecars and activates `--spec-type draft-mtp` + `LLAMA_MTP_PREFILL_LEAN=1` automatically whenever supported.
- **12 GB Blackwell VRAM Budgeter & Universal Speedup (`klod/blackwell/planner.py`)**:
  - Fits dense, MoE (`--n-cpu-moe`), and multimodal models inside 12 GB VRAM without silent PCIe spillover using FlashAttention (`-fa on`), quantized KV cache (`q8_0`/`q4_0`), prefix KV reuse (`--cache-reuse`), and `CUDA_CACHE_MAXSIZE=4GiB`.
  - Automatically engages `draft-dflash`, `draft-eagle3`, or zero-VRAM `ngram-mod` self-speculative decoding for models without MTP heads so every local model runs faster.
- **Multi-Backend Support**: Local GGUF (`llama-server`), local Safetensors (PyTorch SM120 runner), local Ollama daemon, Hugging Face live search & 1-click download, plus optional OpenAI-compatible external endpoints.

### 3. Complete Claude Feature Set
- **Artifacts Canvas**: Live split-screen Preview & editable Code tabs for HTML5 / Three.js, React + Tailwind JSX, SVG, Mermaid diagrams, Markdown Docs, and Slide Decks (`---` delimited) with Desktop/Tablet/Mobile viewports, version history (`v1`, `v2`), Download, Popout, Pin to Sidebar, and 1-click *"Fix with Klod"*.
- **Projects Workspace**: Group chats with Custom Instructions and uploaded Knowledge Base files (`.pdf`, `.docx`, `.xlsx`, `.pptx`, `.csv`, `.md`, source code) with automatic BM25 passage retrieval.
- **Scheduled Tasks**: Built-in background scheduler supporting interval, daily, weekly, and one-time prompts with web search and saved output conversations.
- **Plugins, Connectors, Skills & MCP**:
  - Live Web Search & URL Reader (DuckDuckGo / Wikipedia fallback with inline citations)
  - Sandboxed Code Execution (Python / Node.js / PowerShell / Bash)
  - Optional Authorized Local Workspace File Tools
  - Custom Reusable Skills (`SKILL.md`-style instructions)
  - Real Model Context Protocol (**MCP**) client for both `stdio` and `HTTP JSON-RPC` servers
- **Incognito Mode, Branching, Memory, Styles & Search**:
  - Ephemeral Ghost/Incognito chats excluded from Recents and Memory
  - Message edit & regenerate branching (`< 1 / 2 >`)
  - Cross-chat Memory manager, Writing Styles (*Normal*, *Concise*, *Explanatory*, *Formal*, *Learning*, + Custom), `Ctrl+K` global full-text Search, and voice dictation.

---

## Quick Start

### Prerequisites
- Python 3.10+ (`fastapi`, `uvicorn`, `httpx`, `pydantic`, `python-multipart`, `pypdf`, `huggingface-hub`, `numpy`, `pillow`)
- Node.js 20+ (`npm install && npm run build`)
- Optional for compiling the native CUDA `sm_120` DLL from source: NVIDIA CUDA Toolkit (`nvcc`) + MSVC Build Tools (Windows) or `g++` (Linux).

### Install & Launch
```bash
git clone https://github.com/ahpah-dev/Klod.git
cd Klod
python -m pip install -r requirements.txt
npm install
npm run build
python klod.py serve
```
On Windows, double-click **`Klod.bat`** to build and open Klod in a dedicated desktop window.

### CLI Commands
```bash
# Launch Klod desktop window & server
python klod.py serve

# Run headless server on a fixed port
python klod.py serve --headless --port 8765

# Inspect GPU, native Blackwell CUDA DLL, llama-server, and discovered local models
python klod.py doctor

# Run native CUDA sm_120 hardware & kernel benchmarks
python klod.py bench

# Recompile klod_blackwell.dll / libklod_blackwell.so
python klod.py build-cuda
```

### Tests
```bash
python -m unittest discover -s tests -v
```

---

## License

Released into the public domain under **[The Unlicense](UNLICENSE)** (`LICENSE`).

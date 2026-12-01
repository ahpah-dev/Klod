/**
 * Conversation DAG branching engine (supports editing any user message & regenerating assistant replies).
 */

export function createEmptyTree() {
  return {
    rootId: 'root',
    activeLeafId: 'root',
    nodes: {
      root: { id: 'root', parentId: null, childrenIds: [] },
    },
  };
}

export function addMessageNode(tree, { parentId, role, content, thinking = '', attachments = [], toolEvents = [], metrics = null }) {
  const id = `msg_${crypto.randomUUID().slice(0, 12)}`;
  const parent = tree.nodes[parentId] || tree.nodes[tree.rootId];
  const node = {
    id,
    parentId: parent.id,
    role,
    content,
    thinking,
    attachments,
    toolEvents,
    metrics,
    childrenIds: [],
    createdAt: Date.now() / 1000,
  };
  return {
    ...tree,
    activeLeafId: id,
    nodes: {
      ...tree.nodes,
      [parent.id]: {
        ...parent,
        childrenIds: [...(parent.childrenIds || []), id],
      },
      [id]: node,
    },
  };
}

export function updateMessageNode(tree, nodeId, patch) {
  const existing = tree.nodes[nodeId];
  if (!existing) return tree;
  return {
    ...tree,
    nodes: {
      ...tree.nodes,
      [nodeId]: { ...existing, ...patch },
    },
  };
}

export function getActiveThread(tree) {
  if (!tree || !tree.nodes) return [];
  const path = [];
  let curr = tree.nodes[tree.activeLeafId];
  const visited = new Set();
  while (curr && curr.id !== tree.rootId && !visited.has(curr.id)) {
    visited.add(curr.id);
    const parent = tree.nodes[curr.parentId];
    const siblings = parent?.childrenIds || [curr.id];
    const branchIndex = Math.max(0, siblings.indexOf(curr.id));
    path.push({
      ...curr,
      branchIndex,
      branchTotal: siblings.length,
      siblingIds: siblings,
    });
    curr = parent;
  }
  return path.reverse();
}

export function switchNodeBranch(tree, targetSiblingId) {
  if (!tree.nodes[targetSiblingId]) return tree;
  // Walk down rightmost/latest leaf from targetSiblingId
  let curr = tree.nodes[targetSiblingId];
  const visited = new Set();
  while (curr && curr.childrenIds?.length && !visited.has(curr.id)) {
    visited.add(curr.id);
    const nextId = curr.childrenIds[curr.childrenIds.length - 1];
    if (!tree.nodes[nextId]) break;
    curr = tree.nodes[nextId];
  }
  return {
    ...tree,
    activeLeafId: curr.id,
  };
}

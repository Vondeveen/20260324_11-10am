function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2)
}

const STORAGE_KEY = 'matter-insight-v3'

function loadPersisted() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch { return {} }
}

function savePersisted(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      apiKey: state.apiKey,
      matters: state.matters,
      activeMatterId: state.activeMatterId,
      chatHistories: state.chatHistories,
    }))
  } catch {}
}

const persisted = loadPersisted()
const initialMatters = (persisted.matters ?? []).map(m => ({ ...m, documents: m.documents ?? [] }))

const state = {
  apiKey: persisted.apiKey ?? '',
  matters: initialMatters,
  activeMatterId: persisted.activeMatterId ?? (initialMatters[0]?.id ?? null),
  chatHistories: persisted.chatHistories ?? {},
  status: '',
  modelBadge: '',
}

const listeners = new Set()

function notify() {
  savePersisted(state)
  for (const fn of listeners) fn(state)
}

export const store = {
  getState: () => state,
  subscribe: (fn) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },

  setApiKey: (key) => { state.apiKey = key; notify() },
  setActiveMatter: (id) => { state.activeMatterId = id; notify() },

  newMatter: () => {
    const id = uid()
    state.matters = [{ id, name: 'Untitled matter', createdAt: Date.now(), updatedAt: Date.now(), analysis: null, matterContext: '', documents: [] }, ...state.matters]
    state.activeMatterId = id
    notify()
    return id
  },

  deleteMatter: (id) => {
    state.matters = state.matters.filter(m => m.id !== id)
    if (state.activeMatterId === id) state.activeMatterId = state.matters[0]?.id ?? null
    delete state.chatHistories[id]
    notify()
  },

  setMatterName: (id, name) => {
    state.matters = state.matters.map(m => m.id === id ? { ...m, name, updatedAt: Date.now() } : m)
    notify()
  },

  setMatterDocuments: (id, documents) => {
    state.matters = state.matters.map(m => m.id === id ? { ...m, documents, updatedAt: Date.now() } : m)
    notify()
  },

  toggleDocumentReviewed: (matterId, docId) => {
    state.matters = state.matters.map(m => m.id !== matterId ? m : {
      ...m,
      documents: (m.documents ?? []).map(d => d.id === docId ? { ...d, reviewed: !d.reviewed } : d),
      updatedAt: Date.now(),
    })
    notify()
  },

  setAnalysis: (id, result, matterContext) => {
    state.matters = state.matters.map(m => m.id === id ? { ...m, analysis: result, matterContext, updatedAt: Date.now() } : m)
    notify()
  },

  seedChat: (matterId, msgs) => {
    state.chatHistories = { ...state.chatHistories, [matterId]: msgs }
    notify()
  },

  appendChat: (matterId, msg) => {
    const history = state.chatHistories[matterId] ?? []
    state.chatHistories = { ...state.chatHistories, [matterId]: [...history, msg] }
    notify()
  },

  trimChat: (matterId) => {
    const h = state.chatHistories[matterId] ?? []
    state.chatHistories = { ...state.chatHistories, [matterId]: h.length > 18 ? [...h.slice(0, 2), ...h.slice(-16)] : h }
    notify()
  },

  setStatus: (status, modelBadge = '') => { state.status = status; state.modelBadge = modelBadge; notify() },
  clearStatus: () => { state.status = ''; state.modelBadge = ''; notify() },
  activeMatter: () => state.matters.find(m => m.id === state.activeMatterId) ?? null,
}

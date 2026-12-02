/**
 * Model profiles for chat.
 *
 * DSH exposes its configured API routes through the `llm` service, so the reader
 * can offer any of them without knowing how they are authenticated. A profile is
 * just a saved `{ provider, model, reasoningEffort }` triple with a label; the
 * first option is always "follow the DSH default", which is read live from
 * `agentDefaultModel` and never copied into the library settings.
 */

/** The profile the reader selected, or null for "follow the DSH default". */
export function pickModelProfile(settings) {
  const models = settings?.models
  if (models === undefined || models === null) return null
  if (typeof models.activeId !== 'string' || models.activeId === '') return null
  if (!Array.isArray(models.profiles)) return null
  return models.profiles.find((profile) => profile.id === models.activeId) ?? null
}

/**
 * Which route a chat turn uses: the selected profile, else the plugin config,
 * else the DSH default. The reasoning effort follows the same precedence and is
 * validated later against the model's own capabilities.
 */
export function resolveChatModel({ settings, config, selected }) {
  const profile = pickModelProfile(settings)
  const provider = profile?.provider ?? config?.provider ?? selected?.provider
  const model = profile?.model ?? config?.model ?? selected?.model
  const effort =
    (typeof profile?.reasoningEffort === 'string' && profile.reasoningEffort !== ''
      ? profile.reasoningEffort
      : undefined) ??
    (typeof config?.reasoningEffort === 'string' && config.reasoningEffort !== ''
      ? config.reasoningEffort
      : undefined) ??
    selected?.reasoningEffort
  return { provider, model, effort, profile }
}

/** Display name and capabilities of one route; never throws. */
const describeCache = new Map()
const DESCRIBE_TTL_MS = 60_000

export async function describeModel(llm, provider, model) {
  const base = { provider, model, name: model, reasoning: null }
  if (typeof provider !== 'string' || typeof model !== 'string' || provider === '' || model === '') return base
  if (llm === undefined || llm === null || typeof llm.resolveModelInfo !== 'function') return base
  // The chat bar asks for this on every open; one resolution per minute is enough
  // and keeps an adapter round-trip out of the UI.
  const key = `${provider}\u0000${model}`
  const hit = describeCache.get(key)
  if (hit !== undefined && Date.now() - hit.at < DESCRIBE_TTL_MS) return hit.value
  let value = base
  try {
    const info = await llm.resolveModelInfo(provider, model)
    value = {
      provider,
      model,
      name: typeof info?.name === 'string' && info.name !== '' ? info.name : model,
      reasoning: info?.reasoning ?? null,
    }
  } catch {
    value = base
  }
  describeCache.set(key, { at: Date.now(), value })
  return value
}

/** Registered provider routes, as `{ id, name }`. */
export function listProviders(llm) {
  if (llm === undefined || llm === null || typeof llm.listProviders !== 'function') return []
  try {
    const providers = llm.listProviders()
    if (!Array.isArray(providers)) return []
    return providers
      .filter((entry) => typeof entry?.id === 'string')
      .map((entry) => ({ id: entry.id, name: typeof entry.name === 'string' ? entry.name : entry.id }))
  } catch {
    return []
  }
}

/** Models one provider advertises; an adapter failure is an empty list. */
export async function listModels(llm, provider) {
  if (llm === undefined || llm === null || typeof llm.listModels !== 'function') return []
  try {
    const models = await llm.listModels(provider)
    if (!Array.isArray(models)) return []
    return models
      .filter((entry) => typeof entry?.id === 'string')
      .map((entry) => ({
        id: entry.id,
        name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : entry.id,
      }))
  } catch {
    return []
  }
}

/** Reasoning efforts a route supports, for the profile editor. */
export function describeEfforts(info) {
  const efforts = Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts : []
  return efforts
    .filter((effort) => typeof effort?.id === 'string')
    .map((effort) => ({ id: effort.id, name: typeof effort.name === 'string' ? effort.name : effort.id }))
}

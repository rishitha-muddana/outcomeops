// Update chosen keys in a .env file and leave every other line alone.
export function mergeEnv(text, values) {
  const left = new Map(Object.entries(values))
  for (const [k, v] of left)
    if (!/^[A-Z][A-Z0-9_]*$/.test(k) || /[\s"'`\\#$]/.test(v))
      throw Error('Use a value without spaces, quotes, # or $ for ' + k)
  const lines = text === '' ? [] : text.replace(/\n$/, '').split('\n')
  const out = []
  for (const line of lines) {
    const name = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/)?.[1]
    if (!name || !Object.hasOwn(values, name)) out.push(line)
    else if (left.has(name)) {
      if (left.get(name) !== '') out.push(name + '=' + left.get(name))
      left.delete(name)
    }
  }
  for (const [k, v] of left) if (v !== '') out.push(k + '=' + v)
  return out.join('\n') + '\n'
}

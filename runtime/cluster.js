// Restricted to a single operator-specified deployment, never a user-supplied command.
import { request } from 'node:https'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

export function cluster(env) {
  const {
    KUBE_URL,
    KUBE_NAMESPACE: ns,
    KUBE_DEPLOYMENT: name,
    KUBE_CA,
    KUBE_TOKEN_FILE,
  } = env
  const base = new URL(KUBE_URL)
  if (
    base.protocol !== 'https:' ||
    ![ns, name].every(
      (x) => typeof x === 'string' && /^[a-z0-9][a-z0-9.-]{0,62}$/.test(x),
    )
  )
    throw Error('Invalid deployment target')
  const path = '/apis/apps/v1/namespaces/' + ns + '/deployments/' + name
  const target = base.origin + '/' + ns + '/' + name
  function call(route, body) {
    return new Promise((resolve, reject) => {
      const req = request(
        new URL(route, base),
        {
          method: body ? 'PUT' : 'GET',
          ca: KUBE_CA ? readFileSync(KUBE_CA) : undefined,
          headers: {
            Authorization:
              'Bearer ' + readFileSync(KUBE_TOKEN_FILE, 'utf8').trim(),
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        },
        (res) => {
          let text = ''
          res.on('data', (chunk) => {
            text += chunk
            if (text.length > 2e6) res.destroy(Error('Response too large'))
          })
          res.on('error', reject)
          res.on('end', () => {
            if (res.statusCode !== 200)
              return reject(Error('Kubernetes HTTP ' + res.statusCode))
            try {
              resolve(JSON.parse(text))
            } catch {
              reject(Error('Invalid Kubernetes response'))
            }
          })
        },
      )
      req.on('error', reject)
      req.end(body ? JSON.stringify(body) : undefined)
    })
  }
  async function read() {
    const { metadata, spec, status = {} } = await call(path)
    const desired = spec.replicas ?? 1
    return {
      target,
      uid: metadata.uid,
      rv: metadata.resourceVersion,
      generation: metadata.generation,
      observed: status.observedGeneration ?? 0,
      desired,
      ready: status.readyReplicas ?? 0,
      available: status.availableReplicas ?? 0,
      updated: status.updatedReplicas ?? 0,
    }
  }
  async function scale(current, replicas) {
    const scaled = await call(path + '/scale', {
      apiVersion: 'autoscaling/v1',
      kind: 'Scale',
      metadata: {
        namespace: ns,
        name,
        resourceVersion: current.rv,
        uid: current.uid,
      },
      spec: { replicas },
    })
    return scaled.metadata.resourceVersion
  }
  return { read, scale, target, enabled: env.KUBE_ALLOW_SCALE === 'true' }
}

export function healthy(s) {
  return (
    s.observed >= s.generation &&
    s.available >= s.desired &&
    s.updated === s.desired &&
    s.ready === s.desired
  )
}
export async function proposeScale(store, kube) {
  if (!kube?.enabled) throw Error('Scaling disabled')
  const s = await kube.read()
  if (s.desired < 1 || s.desired >= 5 || !healthy(s))
    throw Error('Only healthy deployments with 1 to 4 replicas can scale')
  return store.propose({
    target: s.target,
    uid: s.uid,
    rv: s.rv,
    generation: s.generation,
    from: s.desired,
    to: s.desired + 1,
  })
}
export async function decide(
  store,
  kube,
  id,
  confirmation,
  { polls = 20, delay = 3000 } = {},
) {
  const pending = store
    .plans()
    .find((x) => x.id === id && x.state === 'proposed')
  if (!pending) throw Error('No pending approval')
  const { plan, created } = pending
  if (confirmation === 'REJECT') {
    store.transition(id, 'proposed', 'rejected')
    return 'rejected'
  }
  if (
    !kube?.enabled ||
    confirmation !== 'SCALE ' + plan.to ||
    plan.target !== kube.target
  )
    throw Error('Approval mismatch')
  if (Date.now() - created > 300000) {
    store.transition(id, 'proposed', 'expired')
    return 'expired'
  }
  store.transition(id, 'proposed', 'executing')
  let outcome = 'check manually'
  try {
    const before = await kube.read()
    if (
      before.uid !== plan.uid ||
      before.rv !== plan.rv ||
      before.desired !== plan.from ||
      before.generation !== plan.generation ||
      !healthy(before)
    )
      outcome = 'stale'
    else {
      await kube.scale(before, plan.to)
      for (let i = 0; i < polls; i++) {
        await sleep(delay)
        const now = await kube.read()
        if (
          now.uid !== plan.uid ||
          now.generation !== plan.generation + 1 ||
          now.desired !== plan.to
        ) {
          outcome = 'concurrent change'
          break
        }
        if (healthy(now)) {
          outcome = 'verified'
          break
        }
        if (i === polls - 1) {
          await kube.scale(now, plan.from)
          for (let j = 0; j < polls; j++) {
            await sleep(delay)
            const old = await kube.read()
            if (
              old.uid !== plan.uid ||
              old.generation !== plan.generation + 2 ||
              old.desired !== plan.from
            )
              break
            if (healthy(old)) {
              outcome = 'rollback verified'
              break
            }
          }
        }
      }
    }
  } finally {
    store.transition(id, 'executing', outcome)
  }
  return outcome
}

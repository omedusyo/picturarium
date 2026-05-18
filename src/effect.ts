import { useEffect, useRef, useState } from "react"

// TODO: In React you have this possibility of sequencing the effects and doing guaranteed cleanup. This is not provided by this Elm reducer.

// TODO: describe the eager vs lazy ways of doing it. The eager one with explicit `clearEffectQueue` that's triggered in `useEffect` that cleans up the runtime in a more controlled/sync way. It's a bit annoying to convince linters to allow this.
// The lazy one is what we're doing now. The cleanup happens during regular internal runtime updates.

export type Effect<BasicEffect> = { tag: "effect"; effects: BasicEffect[] }
export const Effect = {
  none(): Effect<never> {
    return { tag: "effect", effects: [] }
  },
  basic<BasicEffect>(e: BasicEffect): Effect<BasicEffect> {
    return { tag: "effect", effects: [e] }
  },
  add<BasicEffect>(eff0: Effect<BasicEffect>, eff1: Effect<BasicEffect>): Effect<BasicEffect> {
    return { tag: "effect", effects: [...eff0.effects, ...eff1.effects] }
  },
}

function isEffect<BasicEffect>(x: unknown): x is Effect<BasicEffect> {
  return (
    typeof x === "object" &&
    x !== null &&
    "tag" in x &&
    (x as { tag?: unknown }).tag === "effect" &&
    "effects" in x &&
    Array.isArray((x as { effects?: unknown }).effects)
  )
}

// There's an underlying assumption built into `perform`.
//
// When we perform `cmd0, cmd1, cmd2`, but `cmd1` throws:
// - `cmd0` succeeds
// - lastPerformedEffectIdRef advances past `cmd0`
// - `cmd1` throws
// - `cmd2` is not attempted
// - later `cmd0` will be skipped, but `cmd1` may be attempted again

export function useElmReducer<State, Msg, BasicEffect>(
  update: (state: State, msg: Msg) => [State, Effect<BasicEffect>] | State,
  init: () => [State, Effect<BasicEffect>] | State,
  perform: (e: BasicEffect) => void,
): [State, (msg: Msg) => void] {
  const [state, dispatch] = useElmReducerSimplified(liftedUpdate, liftedInit, perform)

  function liftedUpdate(state: State, msg: Msg): [State, Effect<BasicEffect>] {
    return liftStateWithEffect(update(state, msg))
  }

  function liftedInit(): [State, Effect<BasicEffect>] {
    return liftStateWithEffect(init())
  }

  function liftStateWithEffect(
    stateWithEffect: [State, Effect<BasicEffect>] | State,
  ): [State, Effect<BasicEffect>] {
    let newState: State
    let newEff: Effect<BasicEffect>
    if (Array.isArray(stateWithEffect) && isEffect(stateWithEffect[1])) {
      newState = stateWithEffect[0]
      newEff = stateWithEffect[1]
    } else {
      newState = stateWithEffect as State
      newEff = Effect.none()
    }

    return [newState, newEff]
  }

  return [state, dispatch]
}

export function useElmReducerSimplified<State, Msg, BasicEffect>(
  update: (state: State, msg: Msg) => [State, Effect<BasicEffect>],
  init: () => [State, Effect<BasicEffect>],
  perform: (e: BasicEffect) => void,
): [State, (msg: Msg) => void] {
  type QueuedEffect = {
    effect: BasicEffect
    id: number
  }

  type Queue = QueuedEffect[]

  type Runtime = {
    state: State
    // INVARIANT:
    // - pendingEffects are ordered by monotonically increasing id
    // - nextEffectId is the next fresh id
    // - lastPerformedEffectIdRef.current < runtime.nextEffectId
    // - `pendingEffects` is split by `lastPerformedId < nextEffectId` into `[...[garbage_performed_effects], ...[not_yet_performed_or_possibly_attempted_effects]]`, and in totaly can be thought of as `not_yet_garbage_collected_effects`
    pendingEffects: Queue
    nextEffectId: number
  }

  const lastPerformedEffectIdRef = useRef(-1)

  const [{ state, pendingEffects, nextEffectId }, setRuntime] = useState<Runtime>(() => {
    const [initState, initEff] = init()
    const pendingEffects: Queue = []

    let nextEffectId = 0
    for (const e of initEff.effects) {
      pendingEffects.push({ effect: e, id: nextEffectId })
      nextEffectId += 1
    }

    return { state: initState, pendingEffects, nextEffectId }
  })

  function dispatch(msg: Msg): void {
    const lastPerformedId = lastPerformedEffectIdRef.current
    setRuntime((runtime) => {
      const pendingEffects: QueuedEffect[] = runtime.pendingEffects.filter(
        (e) => e.id > lastPerformedId,
      )

      const [newState, newEff] = update(runtime.state, msg)
      if (newEff.effects.length === 0) {
        if (runtime.state === newState && pendingEffects.length === runtime.pendingEffects.length) {
          return runtime
        } else {
          return { ...runtime, state: newState, pendingEffects }
        }
      } else {
        let nextEffectId = runtime.nextEffectId
        for (const e of newEff.effects) {
          pendingEffects.push({ effect: e, id: nextEffectId })
          nextEffectId += 1
        }
        return { ...runtime, state: newState, pendingEffects, nextEffectId }
      }
    })
  }

  useEffect(
    () => {
      for (const e of pendingEffects) {
        if (e.id > lastPerformedEffectIdRef.current) {
          perform(e.effect)
          lastPerformedEffectIdRef.current = e.id
        }
      }
    },
    // TODO: This will give linting errors about `perform`
    [nextEffectId],
  )

  return [state, dispatch]
}

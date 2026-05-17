import { useEffect, useState } from "react"

// TODO: In React you have this possibility of sequencing the effects and doing guaranteed cleanup. This is not provided by this Elm reducer.

export type Effect<BasicEffect> = { tag: "effect", effects: BasicEffect[] }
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
// - `cmd1` throws
// - `cmd2` is not attempted
// - `clearEffectQueue(...)` is not called
// so later `cmd0` will be attempted again.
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

  function liftStateWithEffect(stateWithEffect: [State, Effect<BasicEffect>] | State): [State, Effect<BasicEffect>] {
    let newState: State;
    let newEff: Effect<BasicEffect>;
    if (Array.isArray(stateWithEffect) && stateWithEffect.length === 2 && isEffect(stateWithEffect[1])) {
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
    effect: BasicEffect,
    id: number,
  }

  type Queue = QueuedEffect[]

  type Runtime = {
    state: State,
    // INVARIANT:
    // - pendingEffects are ordered by monotonically increasing id
    // - nextEffectId is the next fresh id
    pendingEffects: Queue,
    nextEffectId: number,
  }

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

  useEffect(() => {
    let lastPerformedId: number | undefined = undefined
    for (const e of pendingEffects) {
      perform(e.effect)
      lastPerformedId = e.id
    }
    if (lastPerformedId !== undefined) {
      clearEffectQueue(lastPerformedId)
    }
  },
    // Intentionally depends on `nextEffectId`, not `pendingEffects`:
    // - clearing performed effects should not re-run this effect.
    [nextEffectId]
  )

  function clearEffectQueue(lastPerformedId: number): void {
    setRuntime(runtime => {
      const pendingEffects = runtime.pendingEffects.filter(e => e.id > lastPerformedId)
      if (pendingEffects.length === runtime.pendingEffects.length) {
        return runtime
      } else {
        return {
          ...runtime,
          pendingEffects,
        }
      }
    })
  }

  function dispatch(msg: Msg): void {
    setRuntime(runtime => {
      const [newState, newEff] = update(runtime.state, msg)
      if (newEff.effects.length === 0) {
        if (runtime.state === newState) {
          return runtime
        } else {
          return { ...runtime, state: newState }
        }
      } else {
        let nextEffectId = runtime.nextEffectId
        const pendingEffects: QueuedEffect[] = [...runtime.pendingEffects]
        for (const e of newEff.effects) {
          pendingEffects.push({ effect: e, id: nextEffectId })
          nextEffectId += 1
        }
        return { ...runtime, state: newState, pendingEffects, nextEffectId }
      }
    })
  }

  return [state, dispatch]
}

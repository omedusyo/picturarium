import type { Result } from "./result"

export type Remote<A, E> = { tag: "loading" } | Result<A, E>

export const Remote = {
  loading(): Remote<never, never> {
    return { tag: "loading" }
  },
  error<E>(error: E): Remote<never, E> {
    return { tag: "error", error }
  },
  loaded<A>(value: A): Remote<A, never> {
    return { tag: "ok", value }
  },
}

import { useCallback, useRef } from "react"
import type { RequestError } from "./request"
import type { Result } from "./result"

// KeyHash is supposed to be something where `===` compares for structural equality (so in JS: number, string).
export type KeyHash = string | number

export function useCache<Key, Value>(
  hash: (key: Key) => KeyHash,
  f: (k: Key) => Promise<Result<Value, RequestError>>,
) {
  const cacheRef = useRef<Map<KeyHash, Promise<Result<Value, RequestError>>>>(new Map())

  const hashRef = useRef(hash)
  const fRef = useRef(f)

  const getCached = useCallback(async function getCached(
    key: Key,
  ): Promise<Result<Value, RequestError>> {
    const keyHash = hashRef.current(key)
    const maybePromise = cacheRef.current.get(keyHash)
    if (maybePromise === undefined) {
      // console.log("CACHE-MISS")
      const promise = fRef.current(key)
      cacheRef.current.set(keyHash, promise)
      const result = await promise
      switch (result.tag) {
        case "ok": {
          return result
        }
        case "error": {
          if (cacheRef.current.get(keyHash) === promise) {
            cacheRef.current.delete(keyHash)
          }
          return result
        }
      }
    } else {
      // console.log("CACHE-HIT")
      const result = await maybePromise
      switch (result.tag) {
        case "ok": {
          return result
        }
        case "error": {
          if (cacheRef.current.get(keyHash) === maybePromise) {
            cacheRef.current.delete(keyHash)
          }
          return result
        }
      }
    }
  }, [])

  return getCached
}

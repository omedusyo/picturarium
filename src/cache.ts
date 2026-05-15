import { useRef } from "react"
import type { RequestError } from "./request"
import { Result } from "./result"

// KeyHash is supposed to be something where `===` compares for structural equality (so in JS: number, string).
export type KeyHash = string | number
export function useCache<Key, Value>(
  hash: (key: Key) => KeyHash,
  f: (k: Key) => Promise<Result<Value, RequestError>>,
) {
  // @PERSONAL_NOTE
  // Could also cache `Promise<ImageId[]>` in case two requests are made really fast one after another (not really the case in this app so whatever)
  const cacheRef = useRef<Map<KeyHash, Value>>(new Map())

  async function getCached(key: Key): Promise<Result<Value, RequestError>> {
    const keyHash = hash(key)
    const maybeValue = cacheRef.current.get(keyHash)
    if (maybeValue === undefined) {
      // console.log("CACHE-MISS")
      const result = await f(key)
      if (result.tag === "ok") {
        cacheRef.current.set(keyHash, result.value)
      }
      return result
    } else {
      // console.log("CACHE-HIT")
      return Result.ok(maybeValue)
    }
  }

  return getCached
}

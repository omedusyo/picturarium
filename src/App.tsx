import { z } from "zod"
import { useReducer, useRef, useEffect, createContext, useContext } from "react"
import {
  CssBaseline,
  Box,
  Button,
  Typography,
  Skeleton,
  Dialog,
  DialogContent,
} from "@mui/material"

// TODO: Use Material UI later.
// TODO: Improve error-handling. Introduce some proper server response.

// For better type-error messages when you have inexhaustive switch cases.
function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${value}`)
}

// === Image ===
type ImageId = string
type ImageRef = string

type Image = {
  id: ImageId
  dimension: Dimension
  source: ImageRef
}

// === Dimension ===

type Dimension = {
  width: number
  height: number
}
const Dimension = {
  medium: { width: 180, height: 180 } as Dimension,
  big: { width: 720, height: 720 } as Dimension,
}

// === Page ===
type PageNumber = number

type Page = {
  page: PageNumber
  limit: number // page size
}
type PageKey = string

const LIMIT = 10
const FIRST_PAGE: PageNumber = 1

const Page = {
  init(): Page {
    return { page: FIRST_PAGE, limit: LIMIT }
  },
  next(page: Page): Page {
    return { ...page, page: page.page + 1 }
  },
  previous(page: Page): Page {
    // Could do
    // if (page.page == FIRST_PAGE) { return page }
    // this preserves identity of object, so is nicer for `useEffect`, but it's waaaay to subtle. So I'm not relying on that.
    return { ...page, page: Math.max(FIRST_PAGE, page.page - 1) }
  },
  eq(page0: Page, page1: Page): boolean {
    return page0.page === page1.page && page0.limit === page1.limit
  },
  // for hashing in maps to avoid identity problems
  key(page: Page): PageKey {
    return `${page.page}:${page.limit}`
  },
  isFirst(page: Page): boolean {
    return page.page === FIRST_PAGE
  },
}

// === api ===
const picsumApiImageSchema = z.object({
  id: z.string(),
  author: z.string(),
  width: z.number(),
  height: z.number(),
  url: z.string(),
  download_url: z.string(), // WARNING: the api-endpoint returns "url" and "download_url". You definitely want "download_url" for image sources.
})
type PicsumApiImage = z.infer<typeof picsumApiImageSchema>

async function getPicsumImages({ page, limit }: Page): Promise<PicsumApiImage[]> {
  const response = await fetch(`https://picsum.photos/v2/list?limit=${limit}&page=${page}`)
  if (!response.ok) {
    throw new Error(`Failed to fetch images: ${response.status}`)
  }

  const json: unknown = await response.json()
  const data = z.array(picsumApiImageSchema).parse(json)

  return data
}

// TODO: We don't really need this.
async function getImages(page: Page): Promise<Image[]> {
  const data = await getPicsumImages(page)
  return data.map(({ id, download_url, width, height }) => ({
    id: id as ImageId,
    dimension: { width, height },
    source: download_url as ImageRef,
  }))
}

async function getImageIds(page: Page): Promise<ImageId[]> {
  const data = await getPicsumImages(page)
  return data.map(({ id }) => id)
}

// Use this for `<img src=... />`
function getImageSource(id: ImageId, dimension: Dimension): ImageRef {
  return `https://picsum.photos/id/${id}/${dimension.width}/${dimension.height}`
}

// === Generic Remote Data ===
type Remote<A, E> = { tag: "loading" } | { tag: "error"; error: E } | { tag: "loaded"; value: A }

const Remote = {
  loading(): Remote<never, never> {
    return { tag: "loading" }
  },
  error<E>(error: E): Remote<never, E> {
    return { tag: "error", error }
  },
  loaded<A>(value: A): Remote<A, never> {
    return { tag: "loaded", value }
  },
}

// === App ===
// TODO: introduce proper error type
type AppError = string

type State = {
  imageIds: Remote<ImageId[], AppError>
  page: Page
  selectedImage: ImageId | undefined
}

const State = {
  init(): State {
    return {
      imageIds: Remote.loading(),
      page: Page.init(),
      selectedImage: undefined,
    }
  },
}

type Msg =
  | { tag: "imagesReceived"; imageIds: ImageId[]; forPage: Page }
  | { tag: "previousButtonClicked" }
  | { tag: "nextButtonClicked" }
  | { tag: "imageClicked"; imageId: ImageId }
  | { tag: "modalCloseButtonClicked" }

function useApp(): [State, Dispatch] {
  const [state, dispatch] = useReducer(update, State.init())

  // === Caching API calls ===
  // Could also cache `Promise<ImageId[]>` in case two requests are made really fast one after another (not really the case in this app so whatever)
  const cacheRef = useRef<Map<PageKey, ImageId[]>>(new Map())

  async function getImageIdsCached(page: Page): Promise<ImageId[]> {
    const pageKey = Page.key(page)
    const maybeImages = cacheRef.current.get(pageKey)
    if (maybeImages === undefined) {
      console.log("CACHE-MISS")
      const images = await getImageIds(page)
      cacheRef.current.set(pageKey, images)
      return images
    } else {
      console.log("CACHE-HIT")
      return maybeImages
    }
  }

  // === initialization & reloading ===
  useEffect(() => {
    // TODO: error-handling
    getImageIdsCached(state.page).then((imageIds) => {
      dispatch({ tag: "imagesReceived", forPage: state.page, imageIds })
    })
  }, [state.page]) // Would have been amazing if we could put `Page.key(state.page)` inside of this. Then the trouble with identity would be gone. But we can't, because React compiler and linter would complain /facepalm

  function update(state: State, msg: Msg): State {
    switch (msg.tag) {
      case "imagesReceived":
        if (Page.eq(state.page, msg.forPage)) {
          return { ...state, imageIds: Remote.loaded(msg.imageIds) }
        } else {
          return state
        }
      case "previousButtonClicked": {
        const newPage = Page.previous(state.page)
        if (Page.eq(newPage, state.page)) {
          return state // preserves identity
        } else {
          return { ...state, page: newPage, imageIds: Remote.loading() }
        }
      }
      case "nextButtonClicked": {
        return { ...state, page: Page.next(state.page), imageIds: Remote.loading() }
      }
      case "imageClicked": {
        console.log(msg.imageId)
        return { ...state, selectedImage: msg.imageId }
      }
      case "modalCloseButtonClicked": {
        console.log("modal closed")
        return { ...state, selectedImage: undefined }
      }
      default:
        return assertNever(msg)
    }
  }

  return [state, dispatch]
}

type Dispatch = (msg: Msg) => void
const DispatchContext = createContext<Dispatch | null>(null)

function useDispatch() {
  const dispatch = useContext(DispatchContext)

  if (dispatch === null) {
    throw new Error("useDispatch must be used inside DispatchContext.Provider")
  }

  return dispatch
}

// === Views ===
function RemoteImages({ images }: { images: Remote<ImageId[], AppError> }) {
  switch (images.tag) {
    case "loading":
      return <ImagesSkeleton />
    case "error":
      return <div>Error: TODO</div>
    case "loaded":
      return <Images images={images.value} />
  }
}

function imageGridStyle(dimension: Dimension) {
  return {
    display: "grid",
    gridTemplateColumns: {
      xs: `repeat(2, ${dimension.width}px)`,
      md: `repeat(5, ${dimension.width}px)`,
    },
    gridAutoRows: `${dimension.height}px`,
    gap: 2,
  }
}

// 2x5 on mobile, 5x2 on desktop (assuming 10 images per page)
function ImagesSkeleton() {
  const images = Array.from({ length: 10 })
  return (
    <Box sx={imageGridStyle(Dimension.medium)}>
      {images.map((_, index) => (
        <Skeleton
          key={index}
          variant="rectangular"
          width={Dimension.medium.width}
          height={Dimension.medium.height}
        ></Skeleton>
      ))}
    </Box>
  )
}

function Images({ images }: { images: ImageId[] }) {
  const dispatch = useDispatch()
  return (
    <Box sx={imageGridStyle(Dimension.medium)}>
      {images.map((imageId) => (
        <Box
          component="img"
          src={getImageSource(imageId, Dimension.medium)}
          onClick={() => dispatch({ tag: "imageClicked", imageId })}
          sx={{
            width: Dimension.medium.width,
            height: Dimension.medium.height,
            objectFit: "cover",
            cursor: "pointer",
          }}
          key={imageId}
          alt=""
        />
      ))}
    </Box>
  )
}

function ImageModal({ selectedImage }: { selectedImage: ImageId | undefined }) {
  const dispatch = useDispatch()
  return (
    <Dialog
      open={selectedImage !== undefined}
      onClose={() => dispatch({ tag: "modalCloseButtonClicked" })}
      maxWidth={false}
    >
      <DialogContent sx={{ p: 0, overflow: "hidden" }}>
        {selectedImage !== undefined && (
          <Box
            component="img"
            src={getImageSource(selectedImage, Dimension.big)}
            sx={{
              display: "block",
              maxWidth: "90vw",
              maxHeight: "80vh",
              objectFit: "contain",
            }}
            alt=""
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

export default function App() {
  const [state, dispatch] = useApp()

  return (
    <>
      <CssBaseline />
      <DispatchContext.Provider value={dispatch}>
        <Box
          component="main"
          sx={{
            minHeight: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
          }}
        >
          <Typography variant="h2">Picturarium</Typography>

          <RemoteImages images={state.imageIds} />

          <Box
            sx={{
              display: "flex",
              flexDirection: "row",
              gap: 2,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Button
              onClick={() => dispatch({ tag: "previousButtonClicked" })}
              disabled={Page.isFirst(state.page)}
            >
              prev
            </Button>
            <Typography
              variant="body1"
              sx={{
                minWidth: 60,
                textAlign: "center",
                color: "oklch(65% 0.02 260)",
              }}
            >
              {state.page.page}
            </Typography>
            <Button onClick={() => dispatch({ tag: "nextButtonClicked" })}>next</Button>
          </Box>
        </Box>

        <ImageModal selectedImage={state.selectedImage} />
      </DispatchContext.Provider>
    </>
  )
}

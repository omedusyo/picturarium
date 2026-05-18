import { useReducer, useEffect, createContext, useContext, useState } from "react"
import {
  Box,
  Button,
  Typography,
  Skeleton,
  Dialog,
  DialogContent,
  CircularProgress,
  Tooltip,
} from "@mui/material"
import { getPicsumImages } from "../api/picsum"
import { Result } from "../result"
import { RequestError } from "../request"
import { Remote } from "../remote"
import { getCaption } from "../api/caption"
import { useCache } from "../cache"

// @PERSONAL_NOTE
// NOTE: There are multiple school of thoughts on how to structure a component.
// - What I prefer is to extract generic components or complex sub-components into their own modules (but this assignment is too simple for that).
//   I also like to keep views/states/messages/initialization/effects/update of one component in one single (even if giant) file (or a structure like `Component/...` + `Component.tsx`)
// - Others school of thought are to grind all of these into fine dust and scatter the files all over the codebase (all state definitions in one giant folder, all messages/updates in another). I prefer not doing that. It violates locality too much for me, and I constantly have to jump between files "far-away".

// === Config ===
// prefered number of cols/rows. The page size (how many images are on a page) is calculated as `columns * rows`
type Config = {
  pageSize: number

  mobileColumns: number
  mobileRows: number

  desktopColumns: number
  desktopRows: number
}

const CONFIG = {
  pageSize: 10,

  mobileColumns: 2,
  mobileRows: 5,

  desktopColumns: 5,
  desktopRows: 2,
} as const satisfies Config
// const CONFIG = {
//   pageSize: 12,

//   mobileColumns: 2,
//   mobileRows: 6,

//   desktopColumns: 4,
//   desktopRows: 3,
// } as const satisfies Config

// @PERSONAL_NOTE
// Could do comptime assert: `size = mobile product`, and `size = desktop product`, but this is pretty heavy in TS.
assertValidConfig(CONFIG)

function assertValidConfig(config: Config): void {
  const mobilePageSize = config.mobileColumns * config.mobileRows
  const desktopPageSize = config.desktopColumns * config.desktopRows

  if (mobilePageSize !== config.pageSize) {
    throw new Error(
      `Invalid config: mobile grid defines ${String(mobilePageSize)} images, but pageSize is ${String(config.pageSize)}`,
    )
  }

  if (desktopPageSize !== config.pageSize) {
    throw new Error(
      `Invalid config: desktop grid defines ${String(desktopPageSize)} images, but pageSize is ${String(config.pageSize)}`,
    )
  }
}

// === Image ===
type ImageId = string
type ImageRef = string

// === Dimension ===
type Dimension = {
  width: number
  height: number
}
const Dimension = {
  medium: { width: 180, height: 180 },
  big: { width: 720, height: 720 },
} satisfies {
  medium: Dimension
  big: Dimension
}

// === Page ===
type PageIndex = number

// @PERSONAL_NOTE
// This is a huge overkill for this type of application - especially because page size is known at compile-time and we can't even change page size at runtime.
// Most of the identity issues down-the line would be trivial if we just used `PageIndex` instead (which is a nice immutable value where equality is structural).
// But in general there's no avoiding objects in js/ts, so during code-review this would allow me to demonstrate understanding of these subtle issues. That's why I chose to use it here.
type Page = {
  index: PageIndex
  size: number
}
type PageKey = string

const FIRST_PAGE: PageIndex = 1

const Page = {
  init(): Page {
    return { index: FIRST_PAGE, size: CONFIG.pageSize }
  },
  next(page: Page): Page {
    return { ...page, index: page.index + 1 }
  },
  previous(page: Page): Page {
    // @PERSONAL_NOTE
    // Could do
    // if (page.index == FIRST_PAGE) { return page }
    // this preserves identity of object, so is nicer for `useEffect`, but it's waaaay to subtle. So I'm not relying on that.
    return { ...page, index: Math.max(FIRST_PAGE, page.index - 1) }
  },
  eq(page0: Page, page1: Page): boolean {
    return page0.index === page1.index && page0.size === page1.size
  },
  // for hashing in maps to avoid identity problems
  key(page: Page): PageKey {
    return `${String(page.index)}:${String(page.size)}`
  },
  isFirst(page: Page): boolean {
    return page.index === FIRST_PAGE
  },
}

// === api ===
async function getImageIds(page: Page): Promise<Result<ImageId[], RequestError>> {
  const result = await getPicsumImages({ page: page.index, limit: page.size })
  return Result.map(result, (data) => data.map(({ id }) => id))
}

// Use this for `<img src=... />`
function getImageSource(id: ImageId, dimension: Dimension): ImageRef {
  return `https://picsum.photos/id/${id}/${String(dimension.width)}/${String(dimension.height)}`
}

// = captions =
const CAPTION_MAX_WORDS = 25

function getCaptionImageUrl(imageId: ImageId): ImageRef {
  const dimension: Dimension = { width: 100, height: 100 }

  return `https://picsum.photos/id/${imageId}/${String(dimension.width)}/${String(dimension.height)}`
}

async function getImageCaption(imageId: ImageId): Promise<Result<string, RequestError>> {
  const result = await getCaption({
    imageUrl: getCaptionImageUrl(imageId),
    maxWords: CAPTION_MAX_WORDS,
  })

  return Result.map(result, ({ description }) => description)
}

// === App ===
type AppError = RequestError

type State = {
  imageIds: Remote<ImageId[], AppError>
  page: Page
  selectedImage: ImageId | undefined

  refreshSignal: boolean // This is here only because of the refresh button. It is an artificial way to trigger a reload without the current page changing. The value is meaningless. It just has to change.
}

const State = {
  init(): State {
    return {
      imageIds: Remote.loading(),
      page: Page.init(),
      selectedImage: undefined,
      refreshSignal: false,
    }
  },
}

type Msg =
  | { tag: "imagesReceived"; result: Result<ImageId[], AppError>; forPage: Page }
  | { tag: "retryButtonClicked" }
  | { tag: "previousButtonClicked" }
  | { tag: "nextButtonClicked" }
  | { tag: "imageClicked"; imageId: ImageId }
  | { tag: "modalCloseButtonClicked" }

// === Caching Context for AI captions ===
type GetImageCaptionCached = (imageId: ImageId) => Promise<Result<string, AppError>>

const ImageCaptionCacheContext = createContext<GetImageCaptionCached | null>(null)

function useGetImageCaptionCached(): GetImageCaptionCached {
  const getImageCaptionCached = useContext(ImageCaptionCacheContext)

  if (getImageCaptionCached === null) {
    throw new Error(
      "useGetImageCaptionCached must be used inside ImageCaptionCacheContext.Provider",
    )
  }

  return getImageCaptionCached
}

function useApp(): [State, Dispatch, GetImageCaptionCached] {
  const [state, dispatch] = useReducer(update, State.init())

  // === Caching API calls ===
  const getImageIdsCached = useCache((page) => Page.key(page), getImageIds)
  const getImageCaptionCached: GetImageCaptionCached = useCache(
    (imageId) => imageId,
    getImageCaption,
  )

  // === effects: initialization & reloading ===

  // == Page Refresh ==
  useEffect(
    () => {
      // This call triggers eslint warning, but it's fine. We don't want to declare `getImageIdsCached` as a dependency.
      void getImageIdsCached(state.page).then((result) => {
        dispatch({ tag: "imagesReceived", forPage: state.page, result })
      })
    },
    // @PERSONAL_NOTE
    // Would have been amazing if we could put `Page.key(state.page)` inside of this. Then the trouble with identity would be gone. But we can't, because React compiler and linter would complain /facepalm
    [state.page, state.refreshSignal, getImageIdsCached],
  )

  // == AI Captions ==
  function update(state: State, msg: Msg): State {
    switch (msg.tag) {
      case "imagesReceived":
        if (Page.eq(state.page, msg.forPage)) {
          return { ...state, imageIds: msg.result }
        } else {
          return state
        }
      case "retryButtonClicked":
        return { ...state, imageIds: Remote.loading(), refreshSignal: !state.refreshSignal }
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
        return { ...state, selectedImage: msg.imageId }
      }
      case "modalCloseButtonClicked": {
        return { ...state, selectedImage: undefined }
      }
      default:
        return msg satisfies never
    }
  }

  return [state, dispatch, getImageCaptionCached]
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
  const dispatch = useDispatch()
  switch (images.tag) {
    case "loading":
      return <ImagesSkeleton />
    case "error":
      return (
        <Box sx={{ position: "relative" }}>
          <ImagesSkeleton visible={false} />
          <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
            <ErrorView
              title="Could not load images"
              error={images.error}
              onRetry={() => {
                dispatch({ tag: "retryButtonClicked" })
              }}
            />
          </Box>
        </Box>
      )
    case "ok":
      return <Images images={images.value} />
  }
}

function imageGridStyle(dimension: Dimension) {
  return {
    display: "grid",
    gridTemplateColumns: {
      xs: `repeat(${String(CONFIG.mobileColumns)}, ${String(dimension.width)}px)`,
      md: `repeat(${String(CONFIG.desktopColumns)}, ${String(dimension.width)}px)`,
    },
    gridAutoRows: `${String(dimension.height)}px`,
    gap: 2,
  }
}

// EXAMPLE: 2x5 on mobile, 5x2 on desktop (assuming 10 images per page)
function ImagesSkeleton({ visible = true }: { visible?: boolean }) {
  const images = Array.from({ length: CONFIG.pageSize })
  return (
    <Box sx={imageGridStyle(Dimension.medium)}>
      {images.map((_, index) =>
        visible ? (
          <Skeleton
            key={index}
            animation="pulse"
            variant="rectangular"
            width={Dimension.medium.width}
            height={Dimension.medium.height}
          />
        ) : (
          <Box
            key={index}
            sx={{
              width: Dimension.medium.width,
              height: Dimension.medium.height,
            }}
          />
        ),
      )}
    </Box>
  )
}

function Images({ images }: { images: ImageId[] }) {
  const dispatch = useDispatch()
  return (
    <Box sx={imageGridStyle(Dimension.medium)}>
      {images.map((imageId) => (
        <Image
          imageId={imageId}
          dimension={Dimension.medium}
          onClick={() => {
            dispatch({ tag: "imageClicked", imageId })
          }}
          key={imageId}
        />
      ))}
    </Box>
  )
}

function Image({
  imageId,
  dimension,
  onClick,
  displayDimension = dimension,
}: {
  imageId: ImageId
  dimension: Dimension
  onClick?: () => void
  displayDimension?: {
    width: number | string
    height: number | string
  }
}) {
  const [loaded, setLoaded] = useState(false)

  return (
    <Box
      sx={{
        position: "relative",
        width: displayDimension.width,
        height: displayDimension.height,
      }}
    >
      {!loaded && (
        <Skeleton
          animation="pulse"
          variant="rectangular"
          width={dimension.width}
          height={dimension.height}
        />
      )}
      <Box
        component="img"
        src={getImageSource(imageId, dimension)}
        onLoad={() => {
          setLoaded(true)
        }}
        onClick={onClick}
        sx={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          cursor: onClick === undefined ? "default" : "pointer",
          opacity: loaded ? 1 : 0,
        }}
        alt=""
      />
    </Box>
  )
}

function ImageModal({ selectedImage }: { selectedImage: ImageId | undefined }) {
  const dispatch = useDispatch()
  return (
    <Dialog
      open={selectedImage !== undefined}
      onClose={() => {
        dispatch({ tag: "modalCloseButtonClicked" })
      }}
      maxWidth={false}
    >
      <DialogContent sx={{ p: 0 }}>
        {selectedImage !== undefined && <OpenImageModal imageId={selectedImage} />}
      </DialogContent>
    </Dialog>
  )
}

function OpenImageModal({ imageId }: { imageId: ImageId }) {
  type State = {
    caption: Remote<string, AppError>
  }

  const [state, setState] = useState<State>({ caption: Remote.loading() })
  const getImageCaptionCached = useGetImageCaptionCached()

  useEffect(
    () => {
      let isAlive = true
      // It is not currently possible to switch images when modal is open. But in case we'd want that, we'd have to also reset `cpation: Remote.loading()`

      void getImageCaptionCached(imageId).then((caption) => {
        if (isAlive) {
          setState({ caption })
        }
      })

      return () => {
        isAlive = false
      }
    },
    // This call triggers eslint warning, but it's fine. We don't want to declare `getImageCaptionCached` as a dependency.
    [imageId, getImageCaptionCached],
  )
  return (
    <Box>
      <Image
        imageId={imageId}
        dimension={Dimension.big}
        displayDimension={{
          width: "min(90vw, 720px)",
          height: "min(65vh, 720px)",
        }}
      />
      <CaptionView caption={state.caption} />
    </Box>
  )
}

function CaptionView({ caption }: { caption: Remote<string, AppError> }) {
  switch (caption.tag) {
    case "loading":
      return (
        <Box sx={{ display: "grid", placeItems: "center", p: 2 }}>
          <CircularProgress size={20} />
        </Box>
      )
    case "error":
      return (
        <Box sx={{ p: 2 }}>
          <ErrorView title="Could not load caption" error={caption.error} />
        </Box>
      )
    case "ok":
      return (
        <Tooltip title={caption.value}>
          <Typography
            variant="body2"
            sx={{
              maxWidth: Dimension.big.width,
              p: 2,
              textAlign: "center",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {caption.value}
          </Typography>
        </Tooltip>
      )
  }
}

export default function Picturarium() {
  const [state, dispatch, getImageCaptionCached] = useApp()

  return (
    <ImageCaptionCacheContext.Provider value={getImageCaptionCached}>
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
              onClick={() => {
                dispatch({ tag: "previousButtonClicked" })
              }}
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
              {state.page.index}
            </Typography>
            <Button
              onClick={() => {
                dispatch({ tag: "nextButtonClicked" })
              }}
            >
              next
            </Button>
          </Box>
        </Box>

        <ImageModal selectedImage={state.selectedImage} />
      </DispatchContext.Provider>
    </ImageCaptionCacheContext.Provider>
  )
}

// === Error view ===
function ErrorView({
  title,
  error,
  onRetry,
}: {
  title?: string
  error: AppError
  onRetry?: () => void
}) {
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 1,
        textAlign: "center",
      }}
    >
      <Typography variant="h6">{title}</Typography>
      <Typography variant="body2" sx={{ color: "oklch(50% 0.02 var(--base-hue))" }}>
        {RequestError.toString(error)}
      </Typography>
      {onRetry !== undefined && (
        <Button variant="outlined" onClick={onRetry}>
          Retry
        </Button>
      )}
    </Box>
  )
}

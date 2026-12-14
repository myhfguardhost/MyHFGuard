import { Card } from "@/components/ui/card"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  BookOpen,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Lock,
  Play,
  PlayCircle,
} from "lucide-react"
import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  getCurrentUserId,
  hasVideoReward,
  rewardUserForVideo,
  VIDEO_REWARD_COINS,
} from "@/lib/coinService"
import {
  educationVideos,
  EducationVideo,
  VIDEO_BASE_PATH,
  videoModules,
} from "@/lib/educationVideos"

/**
 * Watch progress is kept in this browser, per account and per video, so a patient can close the
 * video or refresh the page and carry on later. "done" stays true once the whole video was watched,
 * so the Claim button is still there if they leave before claiming.
 */
type SavedProgress = { watched: number; done: boolean }

function progressKey(userId: string, videoId: string) {
  return `myhfguard.videoProgress.${userId}.${videoId}`
}

function readProgress(userId: string, videoId: string): SavedProgress {
  try {
    const saved = JSON.parse(localStorage.getItem(progressKey(userId, videoId)) ?? "null")
    return {
      watched: typeof saved?.watched === "number" ? saved.watched : 0,
      done: saved?.done === true,
    }
  } catch {
    return { watched: 0, done: false }
  }
}

function writeProgress(userId: string, videoId: string, progress: SavedProgress) {
  try {
    localStorage.setItem(progressKey(userId, videoId), JSON.stringify(progress))
  } catch {
    // Storage full or blocked (private browsing): the video still plays, it just won't resume.
  }
}

export default function Education() {
  const { t, i18n } = useTranslation()
  const isBm = i18n.language === "ms"
  const [query, setQuery] = React.useState("")
  const [openModule, setOpenModule] = React.useState<string | null>("A")
  const [completedVideos, setCompletedVideos] = React.useState<Record<string, boolean>>({})
  const [rewardedVideos, setRewardedVideos] = React.useState<Record<string, boolean>>({})
  const [claimingVideoId, setClaimingVideoId] = React.useState<string | null>(null)
  const [coinMessage, setCoinMessage] = React.useState("")
  // The video the patient clicked; it plays in a pop-up so only one video loads at a time.
  const [openVideo, setOpenVideo] = React.useState<EducationVideo | null>(null)
  const [userId, setUserId] = React.useState<string | null>(null)

  // Bring back videos already watched to the end on this browser, so their Claim button stays open.
  React.useEffect(() => {
    getCurrentUserId()
      .then((id) => {
        setUserId(id)
        const done: Record<string, boolean> = {}
        educationVideos.forEach((video) => {
          if (readProgress(id, video.id).done) done[video.id] = true
        })
        setCompletedVideos((current) => ({ ...done, ...current }))
      })
      .catch(() => setUserId(null))
  }, [])

  React.useEffect(() => {
    async function loadRewardStatus() {
      const result: Record<string, boolean> = {}

      await Promise.all(
        educationVideos.map(async (video) => {
          try {
            result[video.id] = await hasVideoReward(video.id)
          } catch (error) {
            console.error(error)
            result[video.id] = false
          }
        })
      )

      setRewardedVideos(result)
    }

    loadRewardStatus()
  }, [])

  function markCompleted(videoId: string) {
    setCompletedVideos((current) => ({ ...current, [videoId]: true }))
    setCoinMessage("")
  }

  async function handleClaimReward(videoId: string) {
    if (!completedVideos[videoId] || rewardedVideos[videoId]) return

    try {
      setClaimingVideoId(videoId)
      setCoinMessage("")
      const result = await rewardUserForVideo(videoId)

      if (result.success) {
        setRewardedVideos((current) => ({ ...current, [videoId]: true }))
        setCoinMessage(
          t("education.coinsAdded", {
            coins: VIDEO_REWARD_COINS,
            defaultValue: `${VIDEO_REWARD_COINS} coins added successfully!`,
          })
        )
      } else {
        setCoinMessage(result.message)
      }
    } catch (error) {
      console.error(error)
      setCoinMessage(
        t("education.failedAddCoins", {
          defaultValue: "Failed to add coins. Please try again.",
        })
      )
    } finally {
      setClaimingVideoId(null)
    }
  }

  const normalizedQuery = query.trim().toLowerCase()
  const filteredModules = videoModules
    .map((module) => {
      const videos = module.videos.filter((video) => {
        if (!normalizedQuery) return true

        return [module.title, module.titleMs, video.title, video.titleMs]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery)
      })

      return { ...module, videos }
    })
    .filter((module) => module.videos.length > 0)

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto max-w-7xl px-4 py-8">
        <div className="mb-8">
          <h1 className="mb-2 text-3xl font-bold text-foreground">
            {t("education.pageTitle")}
          </h1>
          <p className="text-muted-foreground">
            {t("education.pageDescription")}
          </p>
        </div>

        <div className="mb-6">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("education.searchPlaceholder")}
            aria-label={t("education.searchAria")}
            className="w-full rounded-md border border-border bg-card px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary md:w-96"
          />
        </div>

        <Card className="mb-6 border-yellow-200 bg-yellow-50/60 p-5">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-yellow-100 p-3">
              <Coins className="h-6 w-6 text-yellow-600" />
            </div>
            <div>
              <h2 className="font-bold text-foreground">
                {t("education.videoSectionTitle")}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("education.videoSectionDescription", {
                  coins: VIDEO_REWARD_COINS,
                })}
              </p>
            </div>
          </div>
        </Card>

        <div className="space-y-6">
          {filteredModules.map((module) => {
            const isOpen = normalizedQuery ? true : openModule === module.id

            return (
              <Card key={module.id} className="overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOpenModule(isOpen ? null : module.id)}
                  className="flex w-full items-center justify-between gap-4 p-6 text-left hover:bg-muted/40"
                >
                  <div className="flex items-center gap-4">
                    <div className="rounded-lg bg-primary/10 p-3 text-primary">
                      <BookOpen className="h-6 w-6" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-muted-foreground">
                        {t("education.moduleLabel")} {module.id}
                      </div>
                      <h2 className="text-xl font-bold text-foreground">
                        {isBm ? module.titleMs : module.title}
                      </h2>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {countLabel(module.videos, isBm)}
                      </p>
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="h-5 w-5" />
                  ) : (
                    <ChevronDown className="h-5 w-5" />
                  )}
                </button>

                {isOpen && (
                  <div className="border-t border-border p-6">
                    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                      {module.videos.map((video) => {
                        // English website plays the English video; BM website plays the Malay video.
                        const title = isBm ? video.titleMs : video.title
                        const src = video.videoFile
                          ? `${VIDEO_BASE_PATH}/${isBm ? "ms" : "en"}/${video.videoFile}`
                          : null

                        return (
                          <Card key={video.id} className="overflow-hidden bg-card">
                            {src ? (
                              <button
                                type="button"
                                onClick={() => setOpenVideo(video)}
                                className="group relative block aspect-video w-full overflow-hidden bg-black"
                                aria-label={title}
                              >
                                <img
                                  src={src.replace(/\.mp4$/, ".jpg")}
                                  alt=""
                                  loading="lazy"
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                />
                                <span className="absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/30">
                                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/90 shadow-lg">
                                    <Play className="ml-1 h-8 w-8 fill-primary text-primary" />
                                  </span>
                                </span>
                              </button>
                            ) : (
                              <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 bg-muted text-muted-foreground">
                                <Clock className="h-8 w-8" />
                                <span className="text-sm font-medium">
                                  {isBm ? "Video akan datang" : "Video coming soon"}
                                </span>
                              </div>
                            )}
                            <div className="p-4">
                              <h4 className="mb-4 flex items-start gap-2 font-semibold text-foreground">
                                <PlayCircle className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                                {title}
                              </h4>

                              {src && (
                                <VideoCoinReward
                                  videoId={video.id}
                                  completed={Boolean(completedVideos[video.id])}
                                  rewardedVideos={rewardedVideos}
                                  claiming={claimingVideoId === video.id}
                                  onClaim={() => handleClaimReward(video.id)}
                                />
                              )}
                            </div>
                          </Card>
                        )
                      })}
                    </div>
                  </div>
                )}
              </Card>
            )
          })}
        </div>

        <Dialog
          open={openVideo !== null}
          onOpenChange={(open) => {
            if (!open) setOpenVideo(null)
          }}
        >
          <DialogContent className="max-w-4xl gap-4 p-4 sm:p-6">
            {openVideo?.videoFile && (
              <>
                <DialogTitle className="pr-8 text-lg">
                  {isBm ? openVideo.titleMs : openVideo.title}
                </DialogTitle>
                <NoSkipVideo
                  key={`${isBm ? "ms" : "en"}-${openVideo.videoFile}`}
                  src={`${VIDEO_BASE_PATH}/${isBm ? "ms" : "en"}/${openVideo.videoFile}`}
                  title={isBm ? openVideo.titleMs : openVideo.title}
                  userId={userId}
                  videoId={openVideo.id}
                  onCompleted={() => markCompleted(openVideo.id)}
                />
                <VideoCoinReward
                  videoId={openVideo.id}
                  completed={Boolean(completedVideos[openVideo.id])}
                  rewardedVideos={rewardedVideos}
                  claiming={claimingVideoId === openVideo.id}
                  onClaim={() => handleClaimReward(openVideo.id)}
                />
              </>
            )}
          </DialogContent>
        </Dialog>

        {coinMessage && (
          <div className="mt-5 rounded-md border border-green-200 bg-green-50 px-4 py-3">
            <p className="text-center text-sm font-medium text-green-700">
              {coinMessage}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function countLabel(videos: EducationVideo[], isBm: boolean) {
  const ready = videos.filter((video) => video.videoFile).length
  const soon = videos.length - ready
  const parts: string[] = []
  if (ready > 0) parts.push(`${ready} ${isBm || ready === 1 ? "video" : "videos"}`)
  if (soon > 0) parts.push(isBm ? `${soon} akan datang` : `${soon} coming soon`)
  return parts.join(" · ")
}

/**
 * Plays a video without letting the patient jump ahead, so coins cannot be earned by skipping.
 * Going back to rewatch a part is allowed. Playback speed stays at normal (1x).
 * Coins unlock only when the video reaches the end after being watched all the way through.
 * Progress is saved (see SavedProgress), so the video carries on from where the patient stopped.
 */
function NoSkipVideo({
  src,
  title,
  userId,
  videoId,
  onCompleted,
}: {
  src: string
  title: string
  userId: string | null
  videoId: string
  onCompleted: () => void
}) {
  const { t } = useTranslation()
  // Furthest point (in seconds) the patient has actually watched.
  const watchedUntilRef = React.useRef(0)
  const doneRef = React.useRef(false)
  const lastSavedRef = React.useRef(0)
  const [skipWarning, setSkipWarning] = React.useState(false)
  const skipTimerRef = React.useRef<number>()

  const save = React.useCallback(() => {
    if (!userId) return
    writeProgress(userId, videoId, { watched: watchedUntilRef.current, done: doneRef.current })
  }, [userId, videoId])

  // Save when the pop-up closes or the page is left.
  React.useEffect(() => {
    window.addEventListener("pagehide", save)
    return () => {
      window.removeEventListener("pagehide", save)
      save()
      window.clearTimeout(skipTimerRef.current)
    }
  }, [save])

  function handleLoadedMetadata(event: React.SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget
    if (!userId) return
    const saved = readProgress(userId, videoId)
    doneRef.current = saved.done
    // A finished video can be watched freely again; otherwise carry on from where they stopped.
    watchedUntilRef.current = saved.done ? video.duration : Math.min(saved.watched, video.duration)
    if (!saved.done && saved.watched > 3 && saved.watched < video.duration - 3) {
      video.currentTime = saved.watched
    }
  }

  function handleTimeUpdate(event: React.SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget
    if (video.seeking) return
    // Normal playback moves forward in small steps; only those count as watched.
    if (video.currentTime <= watchedUntilRef.current + 2) {
      watchedUntilRef.current = Math.max(watchedUntilRef.current, video.currentTime)
    }
    // Save every 5 seconds of playback.
    if (Math.abs(video.currentTime - lastSavedRef.current) >= 5) {
      lastSavedRef.current = video.currentTime
      save()
    }
  }

  function handleSeeking(event: React.SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget
    if (video.currentTime > watchedUntilRef.current + 1) {
      video.currentTime = watchedUntilRef.current
      // Tell the patient why the video jumped back: a small red note for 2 seconds.
      setSkipWarning(true)
      window.clearTimeout(skipTimerRef.current)
      skipTimerRef.current = window.setTimeout(() => setSkipWarning(false), 2000)
    }
  }

  function handleRateChange(event: React.SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget
    if (video.playbackRate !== 1) video.playbackRate = 1
  }

  function handleEnded(event: React.SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget
    if (watchedUntilRef.current >= video.duration - 2) {
      doneRef.current = true
      save()
      onCompleted()
    }
  }

  return (
    <div className="relative">
      <video
        src={src}
        title={title}
        controls
        autoPlay
        controlsList="nodownload noplaybackrate"
        disablePictureInPicture
        playsInline
        preload="metadata"
        className="aspect-video w-full bg-black"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onSeeking={handleSeeking}
        onPause={save}
        onRateChange={handleRateChange}
        onEnded={handleEnded}
        onContextMenu={(event) => event.preventDefault()}
      />
      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-none absolute left-1/2 top-3 w-max max-w-[92%] -translate-x-1/2 rounded-xl bg-black/75 px-3 py-1 text-center text-xs font-medium text-red-400 transition-opacity duration-300 ${
          skipWarning ? "opacity-100" : "opacity-0"
        }`}
      >
        {skipWarning
          ? t("education.skipNotAllowed", { defaultValue: "Skipping ahead is not allowed. Please keep watching." })
          : ""}
      </div>
    </div>
  )
}

function VideoCoinReward({
  videoId,
  completed,
  rewardedVideos,
  claiming,
  onClaim,
}: {
  videoId: string
  completed: boolean
  rewardedVideos: Record<string, boolean>
  claiming: boolean
  onClaim: () => void
}) {
  const { t } = useTranslation()
  const isRewarded = rewardedVideos[videoId]

  return (
    <div className="space-y-3 rounded-lg border border-yellow-200 bg-yellow-50 p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Coins className="h-4 w-4 text-yellow-600" />
        <span>{t("education.reward", { coins: VIDEO_REWARD_COINS })}</span>
      </div>

      {!isRewarded && (
        <button
          type="button"
          onClick={onClaim}
          disabled={!completed || claiming}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
        >
          {completed ? <Coins className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
          {claiming
            ? t("education.addingCoins")
            : completed
              ? t("education.claimCoins", { coins: VIDEO_REWARD_COINS })
              : t("education.finishVideoToUnlock", {
                  defaultValue: "Finish the video to unlock the reward",
                })}
        </button>
      )}

      {isRewarded && (
        <div className="flex items-center justify-center gap-2 text-sm font-medium text-green-700">
          <CheckCircle className="h-4 w-4" />
          {t("education.coinsAlreadyClaimed")}
        </div>
      )}
    </div>
  )
}

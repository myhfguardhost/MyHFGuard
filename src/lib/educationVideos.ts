/** The education videos shown on the patient website (My Learning). */

/**
 * The videos are stored in the website itself: public/videos/en/ and public/videos/ms/.
 * Both language folders use the same file name, e.g. "01.mp4".
 * They were made from the client's Drive videos (resized to 720p so the website stays small).
 */
export const VIDEO_BASE_PATH = `${import.meta.env.BASE_URL}videos`

export type EducationVideo = {
  /** Used to remember coin rewards. Keep it the same when the video files change. */
  id: string
  /** Topic number in the "Learning module and videos" list. */
  topicNo: number
  title: string
  titleMs: string
  /** File name inside public/videos/en and public/videos/ms. Leave out while the video is not ready yet. */
  videoFile?: string
}

export type EducationModule = {
  id: string
  title: string
  titleMs: string
  videos: EducationVideo[]
}

/**
 * Modules and topics follow the client's "Learning module and videos" list.
 * Topics without a video yet have no videoFile and show as "coming soon".
 * When the client sends a new video, add it to public/videos/en and public/videos/ms
 * and fill in videoFile for that topic.
 */
export const videoModules: EducationModule[] = [
  {
    id: "A",
    title: "Start here",
    titleMs: "Mulakan di sini",
    videos: [
      {
        id: "hf-what-is-heart-failure",
        topicNo: 1,
        title: "What is heart failure?",
        titleMs: "Apakah kegagalan jantung?",
        videoFile: "01.mp4",
      },
      {
        id: "hf-symptoms-to-watch",
        topicNo: 2,
        title: "Symptoms to watch",
        titleMs: "Simptom yang perlu diperhatikan",
        videoFile: "02.mp4",
      },
      {
        id: "hf-when-to-call-or-go-to-hospital",
        topicNo: 4,
        title: "When to call or go to hospital",
        titleMs: "Bila perlu menghubungi atau pergi ke hospital",
        videoFile: "04.mp4",
      },
      {
        id: "hf-check-ups-and-care-team",
        topicNo: 5,
        title: "Check-ups and your care team",
        titleMs: "Pemeriksaan susulan dan pasukan penjagaan anda",
        videoFile: "05.mp4",
      },
    ],
  },
  {
    id: "B",
    title: "Daily self-care",
    titleMs: "Penjagaan kendiri harian",
    videos: [
      {
        id: "hf-daily-weight-and-numbers",
        topicNo: 3,
        title: "Daily weight and your numbers",
        titleMs: "Berat badan harian dan bacaan anda",
        videoFile: "03.mp4",
      },
      {
        id: "hf-eating-well-and-hidden-salt",
        topicNo: 6,
        title: "Eating well and hidden salt",
        titleMs: "Makan dengan sihat dan garam tersembunyi",
        videoFile: "06.mp4",
      },
      {
        id: "hf-fluids-and-hot-weather",
        topicNo: 7,
        title: "Fluids and hot weather",
        titleMs: "Cecair dan cuaca panas",
        videoFile: "07.mp4",
      },
      {
        id: "hf-exercise-and-cardiac-rehab",
        topicNo: 14,
        title: "Exercise and cardiac rehabilitation",
        titleMs: "Senaman dan pemulihan jantung",
        videoFile: "13.mp4",
      },
      {
        id: "hf-sleep-and-breathing",
        topicNo: 18,
        title: "Sleep and breathing at night",
        titleMs: "Tidur dan pernafasan pada waktu malam",
      },
    ],
  },
  {
    id: "C",
    title: "My medicines",
    titleMs: "Ubat-ubatan saya",
    videos: [
      {
        id: "hf-your-medicines",
        topicNo: 8,
        title: "Your medicines",
        titleMs: "Ubat-ubatan anda",
        videoFile: "08.mp4",
      },
      {
        id: "hf-water-pills",
        topicNo: 9,
        title: "Water pills",
        titleMs: "Pil air (diuretik)",
        videoFile: "09.mp4",
      },
      {
        id: "hf-ace-arb-arni",
        topicNo: 10,
        title: "ACE inhibitor, ARB and ARNI",
        titleMs: "Perencat ACE, ARB dan ARNI",
        videoFile: "10.mp4",
      },
      {
        id: "hf-beta-blockers-mras-sglt2",
        topicNo: 11,
        title: "Beta-blockers, MRAs and SGLT2 inhibitors",
        titleMs: "Penyekat beta, MRA dan perencat SGLT2",
        videoFile: "11.mp4",
      },
      {
        id: "hf-safe-medicines",
        topicNo: 12,
        title: "Safe medicines",
        titleMs: "Ubat yang selamat",
        videoFile: "12.mp4",
      },
    ],
  },
  {
    id: "D",
    title: "Habits and other conditions",
    titleMs: "Tabiat dan keadaan lain",
    videos: [
      {
        id: "hf-smoking-alcohol-drugs",
        topicNo: 15,
        title: "Smoking, alcohol and drugs",
        titleMs: "Merokok, alkohol dan dadah",
        videoFile: "14.mp4",
      },
      {
        id: "hf-blood-pressure-and-cholesterol",
        topicNo: 16,
        title: "Blood pressure and cholesterol",
        titleMs: "Tekanan darah dan kolesterol",
        videoFile: "15.mp4",
      },
      {
        id: "hf-diabetes-and-kidneys",
        topicNo: 17,
        title: "Diabetes and kidneys",
        titleMs: "Diabetes dan buah pinggang",
        videoFile: "16.mp4",
      },
    ],
  },
  {
    id: "E",
    title: "Living well",
    titleMs: "Hidup dengan baik",
    videos: [
      {
        id: "hf-vaccines-travel-driving",
        topicNo: 19,
        title: "Vaccines, travel and driving",
        titleMs: "Vaksin, perjalanan dan memandu",
      },
      {
        id: "hf-mood-and-motivation",
        topicNo: 21,
        title: "Mood, motivation and living well",
        titleMs: "Emosi, motivasi dan hidup dengan baik",
      },
    ],
  },
  {
    id: "F",
    title: "For family and caregivers",
    titleMs: "Untuk keluarga dan penjaga",
    videos: [
      {
        id: "hf-family-and-caregivers",
        topicNo: 20,
        title: "For family and caregivers",
        titleMs: "Untuk keluarga dan penjaga",
      },
    ],
  },
  {
    id: "G",
    title: "Optional topics",
    titleMs: "Topik pilihan",
    videos: [
      {
        id: "hf-implanted-devices",
        topicNo: 22,
        title: "Implanted devices",
        titleMs: "Peranti implan",
      },
      {
        id: "hf-intimacy-pregnancy-menopause",
        topicNo: 23,
        title: "Intimacy, pregnancy and menopause",
        titleMs: "Keintiman, kehamilan dan menopaus",
      },
    ],
  },
]

/** Only topics that already have a video can earn coins. */
export const educationVideos = videoModules
  .flatMap((module) => module.videos)
  .filter((video) => Boolean(video.videoFile))

const LOG_NAMES = {
  'blood pressure': { ms: 'tekanan darah', zh: '血压', ta: 'இரத்த அழுத்தம்' },
  weight: { ms: 'berat badan', zh: '体重', ta: 'எடை' },
  'water & diet': { ms: 'air & diet', zh: '饮水和饮食', ta: 'நீர் மற்றும் உணவு' },
  symptoms: { ms: 'simptom', zh: '症状', ta: 'அறிகுறிகள்' },
  'symptom check': { ms: 'semakan simptom', zh: '症状检查', ta: 'அறிகுறி பரிசோதனை' },
}

const TITLES = {
  'Reminder to log your health data': { ms: 'Peringatan untuk merekod data kesihatan anda', zh: '健康数据记录提醒', ta: 'உங்கள் ஆரோக்கியத் தரவைப் பதிவு செய்ய நினைவூட்டல்' },
  'Daily step reminder': { ms: 'Peringatan langkah harian', zh: '每日步数提醒', ta: 'தினசரி நடை நினைவூட்டல்' },
  "Complete today's vital log": { ms: 'Lengkapkan rekod kesihatan hari ini', zh: '请完成今天的健康记录', ta: 'இன்றைய ஆரோக்கியப் பதிவை நிறைவு செய்யுங்கள்' },
  'Critical BP / Pulse': { ms: 'Tekanan darah / nadi kritikal', zh: '血压/脉搏危急', ta: 'ஆபத்தான இரத்த அழுத்தம் / நாடித் துடிப்பு' },
  'High Blood Pressure': { ms: 'Tekanan darah tinggi', zh: '血压偏高', ta: 'உயர் இரத்த அழுத்தம்' },
  'Critical Heart Rate': { ms: 'Kadar denyutan jantung kritikal', zh: '心率危急', ta: 'ஆபத்தான இதயத் துடிப்பு' },
  'Heart Rate Out of Range': { ms: 'Kadar denyutan jantung di luar julat normal', zh: '心率超出正常范围', ta: 'இதயத் துடிப்பு இயல்பான வரம்பிற்கு வெளியே உள்ளது' },
  'Low SpO₂': { ms: 'SpO₂ rendah', zh: '血氧偏低', ta: 'SpO₂ குறைவு' },
  'Borderline SpO₂': { ms: 'SpO₂ agak rendah', zh: '血氧略低', ta: 'SpO₂ சற்று குறைவு' },
  'Significant Weight Gain': { ms: 'Kenaikan berat badan yang ketara', zh: '体重明显增加', ta: 'குறிப்பிடத்தக்க எடை அதிகரிப்பு' },
  'Rapid Weight Gain': { ms: 'Kenaikan berat badan yang cepat', zh: '体重快速增加', ta: 'விரைவான எடை அதிகரிப்பு' },
  'Weekly Weight Gain': { ms: 'Kenaikan berat badan mingguan', zh: '一周体重增加', ta: 'வாராந்திர எடை அதிகரிப்பு' },
  'Weight Far Above Baseline': { ms: 'Berat badan jauh melebihi berat asas', zh: '体重远高于基线', ta: 'எடை அடிப்படை அளவை விட மிக அதிகம்' },
  'Weight Above Baseline': { ms: 'Berat badan melebihi berat asas', zh: '体重高于基线', ta: 'எடை அடிப்படை அளவை விட அதிகம்' },
  'Systolic BP Above Baseline': { ms: 'Tekanan darah sistolik melebihi paras asas', zh: '收缩压高于基线', ta: 'சிஸ்டாலிக் இரத்த அழுத்தம் அடிப்படை அளவை விட அதிகம்' },
  'Critical Symptom Alert': { ms: 'Amaran simptom kritikal', zh: '症状危急警报', ta: 'ஆபத்தான அறிகுறி எச்சரிக்கை' },
  'Symptom Warning': { ms: 'Amaran simptom', zh: '症状警告', ta: 'அறிகுறி எச்சரிக்கை' },
  'Low Daily Steps': { ms: 'Langkah harian rendah', zh: '今日步数偏低', ta: 'தினசரி நடை குறைவு' },
  'Incomplete Vital Logs': { ms: 'Rekod tekanan darah tidak lengkap', zh: '血压记录不完整', ta: 'இரத்த அழுத்தப் பதிவுகள் முழுமையற்றவை' },
  'Incomplete Weight Logs': { ms: 'Rekod berat badan tidak lengkap', zh: '体重记录不完整', ta: 'எடைப் பதிவுகள் முழுமையற்றவை' },
  'Incomplete Water & Diet Logs': { ms: 'Rekod air & diet tidak lengkap', zh: '饮水和饮食记录不完整', ta: 'நீர் மற்றும் உணவுப் பதிவுகள் முழுமையற்றவை' },
  'Incomplete Symptom Logs': { ms: 'Rekod simptom tidak lengkap', zh: '症状记录不完整', ta: 'அறிகுறிப் பதிவுகள் முழுமையற்றவை' },
}

const NUMBER = '(-?[\\d.,]+)'

const MESSAGES = [
  {
    en: 'Some days this week have no record\\. Please log your (.+) in MyHFGuard every day\\.',
    ms: (list) => `Ada hari dalam minggu ini yang tiada rekod. Sila rekod ${logList(list, 'ms')} anda dalam MyHFGuard setiap hari.`,
    zh: (list) => `这一周有几天没有记录。请每天在 MyHFGuard 记录您的${logList(list, 'zh')}。`,
    ta: (list) => `இந்த வாரம் சில நாட்களில் பதிவு இல்லை. ஒவ்வொரு நாளும் MyHFGuard-இல் இவற்றைப் பதிவு செய்யுங்கள்: ${logList(list, 'ta')}.`,
  },
  {
    en: `You have recorded ${NUMBER} steps today\\.`,
    ms: (n) => `Anda telah merekod ${n} langkah hari ini.`,
    zh: (n) => `您今天走了 ${n} 步。`,
    ta: (n) => `இன்று நீங்கள் ${n} அடிகள் பதிவு செய்துள்ளீர்கள்.`,
  },
  {
    en: `You have recorded ${NUMBER} of your ${NUMBER}-step daily target\\.`,
    ms: (n, target) => `Anda telah merekod ${n} daripada sasaran harian ${target} langkah.`,
    zh: (n, target) => `您今天走了 ${n} 步，每日目标是 ${target} 步。`,
    ta: (n, target) => `உங்கள் தினசரி இலக்கான ${target} அடிகளில் ${n} அடிகள் பதிவு செய்துள்ளீர்கள்.`,
  },
  {
    en: 'Your daily vital log is incomplete\\. Please record: (.+)\\.',
    ms: (list) => `Rekod kesihatan harian anda belum lengkap. Sila rekod: ${logList(list, 'ms')}.`,
    zh: (list) => `您今天的健康记录还没完成。请记录：${logList(list, 'zh')}。`,
    ta: (list) => `உங்கள் இன்றைய ஆரோக்கியப் பதிவு முழுமையாக இல்லை. இவற்றைப் பதிவு செய்யுங்கள்: ${logList(list, 'ta')}.`,
  },
  {
    en: 'BP (\\S+) mmHg, Pulse (\\S+) bpm',
    ms: (bp, pulse) => `Tekanan darah ${bp} mmHg, nadi ${pulse} bpm`,
    zh: (bp, pulse) => `血压 ${bp} mmHg，脉搏 ${pulse} bpm`,
    ta: (bp, pulse) => `இரத்த அழுத்தம் ${bp} mmHg, நாடித் துடிப்பு ${pulse} bpm`,
  },
  {
    en: 'BP (\\S+) mmHg',
    ms: (bp) => `Tekanan darah ${bp} mmHg`,
    zh: (bp) => `血压 ${bp} mmHg`,
    ta: (bp) => `இரத்த அழுத்தம் ${bp} mmHg`,
  },
  {
    en: `Heart rate ${NUMBER} bpm`,
    ms: (n) => `Kadar denyutan jantung ${n} bpm`,
    zh: (n) => `心率 ${n} bpm`,
    ta: (n) => `இதயத் துடிப்பு ${n} bpm`,
  },
  {
    en: `SpO₂ ${NUMBER}%`,
    ms: (n) => `SpO₂ ${n}%`,
    zh: (n) => `血氧 ${n}%`,
    ta: (n) => `SpO₂ ${n}%`,
  },
  {
    en: `Weight increased ${NUMBER} kg over recent readings`,
    ms: (n) => `Berat badan meningkat ${n} kg dalam bacaan terkini`,
    zh: (n) => `最近几次测量体重增加了 ${n} kg`,
    ta: (n) => `சமீபத்திய அளவீடுகளில் எடை ${n} kg அதிகரித்துள்ளது`,
  },
  {
    en: `Weight increased ${NUMBER} kg since previous reading`,
    ms: (n) => `Berat badan meningkat ${n} kg sejak bacaan sebelumnya`,
    zh: (n) => `体重比上一次测量增加了 ${n} kg`,
    ta: (n) => `முந்தைய அளவீட்டிலிருந்து எடை ${n} kg அதிகரித்துள்ளது`,
  },
  {
    en: `Weight increased ${NUMBER} kg in the latest 7 days`,
    ms: (n) => `Berat badan meningkat ${n} kg dalam 7 hari terkini`,
    zh: (n) => `最近 7 天体重增加了 ${n} kg`,
    ta: (n) => `கடந்த 7 நாட்களில் எடை ${n} kg அதிகரித்துள்ளது`,
  },
  {
    en: `Weight is ${NUMBER} kg above baseline`,
    ms: (n) => `Berat badan ${n} kg melebihi berat asas`,
    zh: (n) => `体重比基线高 ${n} kg`,
    ta: (n) => `எடை அடிப்படை அளவை விட ${n} kg அதிகம்`,
  },
  {
    en: `Systolic BP is ${NUMBER} mmHg above baseline`,
    ms: (n) => `Tekanan darah sistolik ${n} mmHg melebihi paras asas`,
    zh: (n) => `收缩压比基线高 ${n} mmHg`,
    ta: (n) => `சிஸ்டாலிக் இரத்த அழுத்தம் அடிப்படை அளவை விட ${n} mmHg அதிகம்`,
  },
  {
    en: `${NUMBER} red-zone symptoms rated 4–5 today\\.`,
    ms: (n) => `${n} simptom zon merah dinilai 4–5 hari ini.`,
    zh: (n) => `今天有 ${n} 项红色区域症状（4–5 分）。`,
    ta: (n) => `இன்று ${n} சிவப்பு மண்டல அறிகுறிகள் 4–5 என மதிப்பிடப்பட்டுள்ளன.`,
  },
  {
    en: '2 or more red-zone symptoms rated 4–5 were detected for 3 consecutive days\\.',
    ms: () => '2 atau lebih simptom zon merah (4–5) direkodkan selama 3 hari berturut-turut.',
    zh: () => '连续 3 天有 2 项或以上红色区域症状（4–5 分）。',
    ta: () => 'தொடர்ந்து 3 நாட்கள் 2 அல்லது அதற்கு மேற்பட்ட சிவப்பு மண்டல அறிகுறிகள் (4–5) பதிவாகியுள்ளன.',
  },
  {
    en: `${NUMBER} orange-zone symptoms rated 2–3 today\\.`,
    ms: (n) => `${n} simptom zon oren dinilai 2–3 hari ini.`,
    zh: (n) => `今天有 ${n} 项橙色区域症状（2–3 分）。`,
    ta: (n) => `இன்று ${n} ஆரஞ்சு மண்டல அறிகுறிகள் 2–3 என மதிப்பிடப்பட்டுள்ளன.`,
  },
  {
    en: '2 or more orange-zone symptoms rated 2–3 were detected for 3 consecutive days\\.',
    ms: () => '2 atau lebih simptom zon oren (2–3) direkodkan selama 3 hari berturut-turut.',
    zh: () => '连续 3 天有 2 项或以上橙色区域症状（2–3 分）。',
    ta: () => 'தொடர்ந்து 3 நாட்கள் 2 அல்லது அதற்கு மேற்பட்ட ஆரஞ்சு மண்டல அறிகுறிகள் (2–3) பதிவாகியுள்ளன.',
  },
  {
    en: `Only ${NUMBER} steps recorded today`,
    ms: (n) => `Hanya ${n} langkah direkodkan hari ini`,
    zh: (n) => `今天只有 ${n} 步`,
    ta: (n) => `இன்று ${n} அடிகள் மட்டுமே பதிவாகியுள்ளன`,
  },
  {
    en: `${NUMBER} days without (vital|weight|water & diet|symptom) log in the latest 7 days`,
    ms: (n, log) => `${n} hari tanpa rekod ${dayLog(log, 'ms')} dalam 7 hari terkini`,
    zh: (n, log) => `最近 7 天有 ${n} 天没有记录${dayLog(log, 'zh')}`,
    ta: (n, log) => `கடந்த 7 நாட்களில் ${n} நாட்கள் பதிவு இல்லை: ${dayLog(log, 'ta')}`,
  },
].map((entry) => ({ ...entry, whole: new RegExp(`^${entry.en}$`) }))

function logList(text, language) {
  const names = text.split(/, | and /).map((name) => LOG_NAMES[name]?.[language] || name)
  return names.join(language === 'zh' ? '、' : ', ')
}

function dayLog(log, language) {
  const name = { vital: 'blood pressure', symptom: 'symptoms' }[log] || log
  return LOG_NAMES[name][language]
}

function notificationLanguage(saved) {
  const value = String(saved || '').trim().toLowerCase()
  if (value === 'bm' || value === 'ms') return 'ms'
  if (value === 'zh' || value === 'ta') return value
  return 'en'
}

function translateMessage(message, language) {
  for (const entry of MESSAGES) {
    const match = message.match(entry.whole)
    if (match) return entry[language](...match.slice(1))
  }
  const steps = message.indexOf(' You have recorded ')
  if (steps > 0) {
    const first = translateMessage(message.slice(0, steps), language)
    const second = translateMessage(message.slice(steps + 1), language)
    if (first && second) return `${first}${language === 'zh' ? '' : ' '}${second}`
  }
  return null
}

function notificationText(title, message, saved) {
  const language = notificationLanguage(saved)
  if (language === 'en') return { title, message }
  const translatedTitle = TITLES[title]?.[language]
  const translatedMessage = translateMessage(message, language)
  if (!translatedTitle || !translatedMessage) return { title, message }
  return { title: translatedTitle, message: translatedMessage }
}

module.exports = { notificationText, notificationLanguage }

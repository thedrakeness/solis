export type Condition = 'clear' | 'partly' | 'cloudy' | 'rain' | 'storm' | 'snow'
export type TOD = 'dawn' | 'sunrise' | 'morning' | 'latemorning' | 'midday' | 'afternoon' | 'golden' | 'evening' | 'dusk' | 'night'
export type Unit = 'F' | 'C'
export type Tab = 'overview' | 'hourly' | 'fiveday' | 'trends'

export interface Location {
  name: string
  region: string
  country: string
  lat: number
  lon: number
  timezone: string
  displayName: string
}

export interface HourData {
  hour: number
  isoTime: string
  temp: number
  condition: Condition
  /** How heavy the sky looks, 0–1: cloud cover weighted by height (see skyFrom) */
  cover: number
  /** How hard rain or snow is falling, 0–1; 0 when it's dry (see precipLevel) */
  precip: number
  precipProb: number
  windSpeed: number
}

export interface DayData {
  /** Midday of the day, local time: when the scrubber previews it */
  isoTime: string
  /** How heavy the sky looks at midday, 0–1 */
  cover: number
  /** How hard rain or snow falls at midday, 0–1 */
  precip: number
  /** The day's strongest wind, mph */
  windSpeed: number
  dayName: string
  dateStr: string
  isToday: boolean
  condition: Condition
  description: string
  hi: number
  lo: number
  precipProb: number
}

export interface CurrentData {
  temp: number
  feelsLike: number
  condition: Condition
  /** How heavy the sky looks, 0–1: cloud cover weighted by height (see skyFrom) */
  cover: number
  /** How hard rain or snow is falling, 0–1; 0 when it's dry (see precipLevel) */
  precip: number
  windSpeed: number
  windDir: string
  windDeg: number
  humidity: number
  precipProb: number
  aqi: number | null
  aqiLabel: string
}

export interface MonthSummary {
  month: string
  hi: number
  lo: number
  rain: number
  rainRel: number
}

// Local times at the location, one entry per forecast day
export interface SunTimes {
  sunrise: string
  sunset: string
}

export interface WeatherData {
  current: CurrentData
  hours: HourData[]
  days: DayData[]
  sun: SunTimes[]
  weeklyHighs: { label: string; value: number; isCurrent: boolean }[]
  weeklyPrecip: { label: string; value: number; isCurrent: boolean }[]
  monthlySummary: MonthSummary[]
}

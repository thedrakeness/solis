import { useState, useEffect, useCallback, useRef } from 'react'
import type { Location, Unit, WeatherData } from '../types'
import { fetchWeather } from '../lib/api'
import { REFRESH_INTERVAL_MS } from '../constants'

interface UseWeatherResult {
  weather: WeatherData | null
  loading: boolean
  error: string | null
  reload: () => void
}

export function useWeather(location: Location, unit: Unit): UseWeatherResult {
  const [weather, setWeather] = useState<WeatherData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Only the newest request may report back, so a slow response for the
  // previous location can't overwrite the one the user just picked
  const latest = useRef(0)

  // A background refresh swaps the data in quietly instead of blanking the app
  const load = useCallback(async (background = false) => {
    const request = ++latest.current
    if (!background) {
      setLoading(true)
      setError(null)
    }
    try {
      const data = await fetchWeather(location, unit === 'F' ? 'fahrenheit' : 'celsius')
      if (request === latest.current) { setWeather(data); setError(null) }
    } catch (e) {
      // A failed refresh keeps what's on screen; the next one tries again
      if (request === latest.current && !background) setError('Unable to load weather data. Check your connection and try again.')
      console.error(e)
    } finally {
      if (request === latest.current) setLoading(false)
    }
  }, [location, unit])

  useEffect(() => {
    load()
    const t = setInterval(() => load(true), REFRESH_INTERVAL_MS)
    return () => clearInterval(t)
  }, [load])

  return { weather, loading, error, reload: () => load() }
}

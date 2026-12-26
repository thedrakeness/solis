import { useState, useEffect, useCallback } from 'react'
import type { Tab, Unit, Location, Condition } from './types'
import { localIso, todAt, isNightTod } from './lib/utils'
import { skyTopColor } from './lib/sky'
import { Sky } from './components/Sky'
import GlyphLoader from './components/GlyphLoader'
import { Splash } from './components/Splash'
import { WeatherScene } from './components/WeatherScene'
import { Overview } from './components/Overview'
import { Hourly } from './components/Hourly'
import { FiveDay } from './components/FiveDay'
import { Trends } from './components/Trends'
import { LocationSearch } from './components/LocationSearch'
import { Icons } from './components/Icons'
import { useWeather } from './hooks/useWeather'
import { DEFAULT_LOCATION, TABS, STORAGE_KEYS } from './constants'

export default function App() {
  const [tab, setTab] = useState<Tab>(
    () => (localStorage.getItem(STORAGE_KEYS.tab) as Tab) || 'overview'
  )
  const [unit, setUnit] = useState<Unit>(
    () => (localStorage.getItem(STORAGE_KEYS.unit) as Unit) || 'F'
  )
  const [location, setLocation] = useState<Location>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.location)
      return saved ? (JSON.parse(saved) as Location) : DEFAULT_LOCATION
    } catch {
      return DEFAULT_LOCATION
    }
  })
  const [menuOpen, setMenuOpen] = useState(false)

  const { weather, loading, error, reload } = useWeather(location, unit)

  // First-load intro: holds until the forecast is in and the sky is drawn.
  // The scene gets a deadline, so a slow or failed load can't keep it up
  const [intro, setIntro] = useState<'on' | 'exiting' | 'off'>('on')
  const [sceneSettled, setSceneSettled] = useState(false)
  const onSceneSettled = useCallback(() => setSceneSettled(true), [])
  useEffect(() => {
    const t = setTimeout(() => setSceneSettled(true), 8000)
    return () => clearTimeout(t)
  }, [])
  const onIntroExit = useCallback(() => setIntro('exiting'), [])
  const onIntroDone = useCallback(() => setIntro('off'), [])
  // The sun, moon, clouds, stars and rain wait with the app: during the intro only
  // the sky's colour shows. Once the astrolabe has gone they fade in together
  const [introScene, setIntroScene] = useState<'hidden' | 'showing' | 'shown'>('hidden')
  useEffect(() => {
    if (intro === 'exiting') setIntroScene('showing')
  }, [intro])
  useEffect(() => {
    if (introScene !== 'showing') return
    const t = setTimeout(() => setIntroScene('shown'), 2000)
    return () => clearTimeout(t)
  }, [introScene])
  useEffect(() => {
    const root = document.documentElement.classList
    root.toggle('intro', introScene === 'hidden')
    root.toggle('intro-exit', introScene === 'showing')
  }, [introScene])

  const [time, setTime] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  // The sky and clock follow the selected location, not this device
  const timeZone = location.timezone || undefined
  const tod = todAt(localIso(time, timeZone), weather?.sun)
  const night = isNightTod(tod)
  const currentCond = weather?.current.condition ?? 'clear'
  const [scrubPreview, setScrubPreview] = useState<{ condition: Condition; cover: number; precip: number; isoTime: string } | null>(null)
  const sceneTod = scrubPreview ? todAt(scrubPreview.isoTime, weather?.sun) : tod
  const sceneCond = scrubPreview?.condition ?? currentCond
  const sceneCover = scrubPreview?.cover ?? weather?.current.cover ?? 0.1
  const scenePrecip = scrubPreview?.precip ?? weather?.current.precip ?? 0
  const sceneDay = !isNightTod(sceneTod) && (sceneCond === 'clear' || sceneCond === 'partly')
  const skyDay = !night && currentCond !== 'rain' && currentCond !== 'storm'
  const tabTitle = TABS.find(t => t.key === tab)?.label ?? ''
  const dayStr = time.toLocaleDateString([], { weekday: 'short', timeZone }).toUpperCase()
  const timeStr = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone })

  useEffect(() => { localStorage.setItem(STORAGE_KEYS.tab, tab) }, [tab])
  useEffect(() => { localStorage.setItem(STORAGE_KEYS.unit, unit) }, [unit])
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.location, JSON.stringify(location))
  }, [location])

  function handleSetLocation(loc: Location) {
    setLocation(loc)
    setMenuOpen(false)
  }

  function handleTab(key: Tab) {
    setTab(key)
    setMenuOpen(false)
  }

  return (
    <>
      <Sky tod={tod} cond={currentCond} />
      <WeatherScene tod={sceneTod} cond={sceneCond} cover={sceneCover} precip={scenePrecip} lat={location.lat} scrubbing={scrubPreview !== null} onSettled={onSceneSettled} />

      {intro !== 'off' && <Splash ready={!loading && sceneSettled} onExit={onIntroExit} onDone={onIntroDone} />}

      {loading && intro === 'off' && (
        <div className="center-state">
          <div className="spinner" />
          <GlyphLoader />
          <div className="state-txt">Loading weather</div>
        </div>
      )}

      {!loading && error && (
        <div className="center-state">
          <div className="state-txt">{error}</div>
          <button className="retry-btn" onClick={reload}>Retry</button>
        </div>
      )}

      {!loading && !error && weather && (
        <div className={`app${intro === 'on' ? ' app--intro' : ''}${night ? ' is-night' : ''}${sceneDay ? ' scene-day' : ''}${skyDay ? ' sky-day' : ''}`}>
          {/* Mobile top bar */}
          <div className="mobile-bar" style={{ background: skyTopColor(tod, currentCond) }}>
            <div className="mobile-brand">SOLIS</div>
            <div className="mobile-loc-wrap">
              <LocationSearch currentLocation={location} onSelect={handleSetLocation} variant="overview" />
            </div>
            <button className="hamburger" onClick={() => setMenuOpen(true)} aria-label="Menu">
              <Icons.Menu size={20} />
            </button>
          </div>

          {/* Desktop sidebar */}
          <aside className="sidebar">
            <div className="brand">SOLIS</div>
            {TABS.map(t => (
              <button
                key={t.key}
                className={`navbtn${tab === t.key ? ' active' : ''}`}
                onClick={() => handleTab(t.key)}
              >
                {t.label}
              </button>
            ))}
            <div className="sidebar-foot">
              <div>CURRENT LOCATION</div>
              <div className="coord">{location.name}</div>
              <div>{location.lat.toFixed(2)}°{location.lat >= 0 ? 'N' : 'S'}</div>
              <div>{Math.abs(location.lon).toFixed(2)}°{location.lon >= 0 ? 'E' : 'W'}</div>
            </div>
          </aside>

          {/* Mobile slide-out menu */}
          <div className={`menu-overlay${menuOpen ? ' open' : ''}`}>
            <div className="menu-head">
              <div className="brand">SOLIS</div>
              <button className="menu-close" onClick={() => setMenuOpen(false)}>×</button>
            </div>
            <div className="menu-nav">
              {TABS.map(t => (
                <button
                  key={t.key}
                  className={`navbtn${tab === t.key ? ' active' : ''}`}
                  onClick={() => handleTab(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="sidebar-foot mt-auto">
              <div>CURRENT LOCATION</div>
              <div className="coord">{location.name}</div>
            </div>
          </div>

          {/* Main content */}
          <main className={`main${tab === 'overview' ? ' main--snap' : ''}`}>
            <div className="topbar">
              <div className="flex items-center gap-4 relative">
                <h1><span className="crumb">{tabTitle}</span></h1>
                <LocationSearch currentLocation={location} onSelect={handleSetLocation} variant="topbar" />
              </div>
              <div className="topbar-right">
                <div className="topbar-clock">
                  <span className="ov-meta-date">{dayStr}</span>
                  <span className="ov-meta-time">{timeStr}</span>
                </div>
                <div className="unit-toggle">
                  <button className={unit === 'F' ? 'active' : ''} onClick={() => setUnit('F')}>°F</button>
                  <button className={unit === 'C' ? 'active' : ''} onClick={() => setUnit('C')}>°C</button>
                </div>
              </div>
            </div>

            {tab === 'overview' && (
              <div key="ov" className="page-enter">
                <Overview
                  data={weather}
                  unit={unit}
                  onGoTab={handleTab}
                  location={location}
                  onSelectLocation={handleSetLocation}
                  onScrubChange={setScrubPreview}
                />
              </div>
            )}
            {tab === 'hourly' && (
              <div key="hr" className="page-enter">
                <Hourly data={weather} unit={unit} />
              </div>
            )}
            {tab === 'fiveday' && (
              <div key="fd" className="page-enter">
                <FiveDay data={weather} unit={unit} />
              </div>
            )}
            {tab === 'trends' && (
              <div key="tr" className="page-enter">
                <Trends data={weather} unit={unit} />
              </div>
            )}
          </main>
        </div>
      )}
    </>
  )
}

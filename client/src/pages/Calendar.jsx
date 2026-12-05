import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { assignTripColors, formatDateKey, getMonthGrid, indexTripsByDate, toDateKey } from './calendarModel.mjs';
import { apiRequest } from '../services/api.js';

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function Calendar({ trips, refreshTrips }) {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(() => toDateKey(new Date()));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [weather, setWeather] = useState([]);
  const [weatherState, setWeatherState] = useState('idle');

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try { await refreshTrips(); }
    catch (e) { setError(e.message || 'Could not load your trips.'); }
    finally { setLoading(false); }
  }, [refreshTrips]);

  useEffect(() => { reload(); }, [reload, month.getFullYear(), month.getMonth()]);

  const colors = useMemo(() => assignTripColors(trips), [trips]);
  const tripsByDate = useMemo(() => indexTripsByDate(trips), [trips]);
  const days = useMemo(() => getMonthGrid(month), [month]);
  const selectedTrips = tripsByDate.get(selectedDate) || [];
  const todayKey = toDateKey(new Date());

  useEffect(() => {
    let active = true;
    if (!selectedTrips.length) { setWeather([]); setWeatherState('idle'); return undefined; }
    setWeatherState('loading');
    Promise.all(selectedTrips.map(async trip => {
      try { const result = await apiRequest(`/api/v1/trips/${encodeURIComponent(trip.id)}/weather`); return { trip, ...result.data }; }
      catch (e) { return { trip, error: e.message || 'Weather is temporarily unavailable.' }; }
    })).then(result => { if (active) { setWeather(result); setWeatherState('ready'); } });
    return () => { active = false; };
  }, [selectedTrips.map(trip => trip.id).join('|')]);

  function changeMonth(offset) {
    const next = new Date(month.getFullYear(), month.getMonth() + offset, 1);
    setMonth(next);
    setSelectedDate(toDateKey(next));
  }

  function goToToday() {
    const now = new Date();
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    setSelectedDate(toDateKey(now));
  }

  return <section className="calendar-page" aria-label="Trip calendar">
    <div className="calendar-heading">
      <div><p className="eyebrow">YOUR ADVENTURES, AT A GLANCE</p><h2>{month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h2><p className="muted">Every trip, with its own color. Select a day to see what’s planned.</p></div>
      <div className="calendar-controls"><button type="button" className="calendar-today" onClick={goToToday}>Today</button><button type="button" aria-label="Previous month" className="calendar-arrow" onClick={() => changeMonth(-1)}>‹</button><button type="button" aria-label="Next month" className="calendar-arrow" onClick={() => changeMonth(1)}>›</button></div>
    </div>
    {loading && <p className="calendar-status" role="status">Loading your trips…</p>}
    {error && <div className="calendar-error" role="alert"><span>{error}</span><button type="button" className="text-btn" onClick={reload}>Try again</button></div>}
    <div className="calendar-layout">
      <div className="calendar-board">
        <div className="calendar-weekdays" aria-hidden="true">{weekdays.map(day => <span key={day}>{day}</span>)}</div>
        <div className="calendar-grid">
          {days.map(day => {
            const key = toDateKey(day);
            const scheduled = tripsByDate.get(key) || [];
            const isCurrentMonth = day.getMonth() === month.getMonth();
            return <button type="button" key={key} className={`calendar-day ${isCurrentMonth ? '' : 'outside-month'} ${key === selectedDate ? 'selected' : ''} ${key === todayKey ? 'today' : ''}`} aria-pressed={key === selectedDate} aria-label={`${formatDateKey(key)}${scheduled.length ? `, ${scheduled.length} ${scheduled.length === 1 ? 'trip' : 'trips'}: ${scheduled.map(t => t.name).join(', ')}` : ', no trips'}`} onClick={() => setSelectedDate(key)}>
              <span className="calendar-day-number">{day.getDate()}</span>
              {scheduled.length > 0 && <span className="calendar-day-trips"><span className="calendar-dots">{scheduled.slice(0, 5).map(trip => <i key={trip.id} style={{ backgroundColor: colors[trip.id] }} />)}{scheduled.length > 5 && <b>+{scheduled.length - 5}</b>}</span><span className="calendar-day-count">{scheduled.length} {scheduled.length === 1 ? 'trip' : 'trips'}</span></span>}
            </button>;
          })}
        </div>
      </div>
      <aside className="calendar-day-panel" aria-live="polite">
        <p className="eyebrow">SELECTED DAY</p><h3>{formatDateKey(selectedDate)}</h3>
        {selectedTrips.length ? <div className="calendar-day-list">{selectedTrips.map(trip => <article className="calendar-event" key={trip.id} style={{ '--trip-color': colors[trip.id] }}><span className="calendar-event-swatch" aria-hidden="true" /><div className="calendar-event-content"><h4>{trip.name}</h4><p className="calendar-event-destination">{trip.destination}</p><p>{formatDateKey(trip.startDate.slice(0, 10))} – {formatDateKey(trip.endDate.slice(0, 10))}</p><Link to={`/trips/${encodeURIComponent(trip.id)}`}>Open trip details →</Link></div></article>)}</div> : <div className="calendar-no-events"><span aria-hidden="true">✦</span><p>No trips planned for this day.</p><small>Choose another date or plan a new adventure.</small></div>}
        {selectedTrips.length > 0 && <section className="calendar-weather"><h4>Expected Weather During Your Trip</h4>{weatherState === 'loading' && <p className="muted">Loading forecast…</p>}{weatherState === 'ready' && weather.map(item => <div key={item.trip.id} className="calendar-weather-trip"><strong>{item.trip.name} · {item.location?.label || item.trip.destination}</strong>{item.error ? <p className="muted">{item.error}</p> : <>{item.current && <p className="calendar-weather-current">Now: {item.current.temperature_2m}°C · Humidity {item.current.relative_humidity_2m}% · Wind {item.current.wind_speed_10m} km/h</p>}{item.forecastAvailable ? <ul>{item.forecast.map(day => <li key={day.date}><span>{formatDateKey(day.date)}</span><span>{weatherLabel(day.code)} · {day.low}°–{day.high}°C{day.rainProbability == null ? '' : ` · Rain ${day.rainProbability}%`}</span></li>)}</ul> : <p className="muted">{item.forecastUnavailable || item.message}</p>}{item.forecast.some(day => [51,53,55,56,57,61,63,65,66,67,80,81,82,95,96,99].includes(day.code)) && <p className="weather-tip">Rain may be likely during your trip; consider packing an umbrella.</p>}{item.forecast.some(day => day.high >= 32) && <p className="weather-tip">Warm temperatures are expected; carry sunscreen and stay hydrated.</p>}</>}<small>Weather data by Open-Meteo</small></div>)}</section>}
      </aside>
    </div>
    {trips.length > 0 ? <section className="calendar-legend" aria-label="Trip color legend"><div className="calendar-legend-heading"><h3>Your trips</h3><span>{trips.length} {trips.length === 1 ? 'trip' : 'trips'}</span></div><div className="calendar-legend-list">{trips.map(trip => <Link className="calendar-legend-item" key={trip.id} to={`/trips/${encodeURIComponent(trip.id)}`}><i style={{ backgroundColor: colors[trip.id] }} /><span><strong>{trip.name}</strong><small>{trip.destination} · {formatDateKey(trip.startDate.slice(0, 10))} – {formatDateKey(trip.endDate.slice(0, 10))}</small></span><b aria-hidden="true">→</b></Link>)}</div></section> : !loading && <div className="calendar-empty"><span aria-hidden="true">✦</span><h3>Your calendar is ready</h3><p>Create a trip to see your travel dates here. Each trip will have its own color.</p></div>}
  </section>;
}

function weatherLabel(code) {
  if (code === 0) return 'Clear';
  if ([1, 2, 3].includes(code)) return 'Partly cloudy';
  if ([45, 48].includes(code)) return 'Fog';
  if ([51, 53, 55, 56, 57].includes(code)) return 'Drizzle';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'Rain';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'Snow';
  if ([95, 96, 99].includes(code)) return 'Thunderstorm';
  return 'Forecast';
}

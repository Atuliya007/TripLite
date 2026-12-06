import { useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../services/api.js';

const condition = code => code === 0 ? 'Clear' : [1,2,3].includes(code) ? 'Partly cloudy' : [45,48].includes(code) ? 'Fog' : [51,53,55,56,57].includes(code) ? 'Drizzle' : [61,63,65,66,67,80,81,82].includes(code) ? 'Rain' : [71,73,75,77,85,86].includes(code) ? 'Snow' : [95,96,99].includes(code) ? 'Thunderstorm' : 'Forecast';
const mapUrl = place => `https://www.openstreetmap.org/export/embed.html?bbox=${place.longitude - 0.18}%2C${place.latitude - 0.12}%2C${place.longitude + 0.18}%2C${place.latitude + 0.12}&layer=mapnik&marker=${place.latitude}%2C${place.longitude}`;

export default function DiscoverDestinations({ onPlan }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [weather, setWeather] = useState(null);
  const [places, setPlaces] = useState([]);
  const [saved, setSaved] = useState([]);
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [weatherError, setWeatherError] = useState('');
  const [placesError, setPlacesError] = useState('');
  const [savedLoading, setSavedLoading] = useState(true);
  const detailRequestRef = useRef({ key: '', promise: null });

  async function loadSaved() {
    setSavedLoading(true);
    try { const response = await apiRequest('/api/v1/destinations/saved'); setSaved(response.data || []); }
    catch (e) { setError(e.message); }
    finally { setSavedLoading(false); }
  }
  useEffect(() => { loadSaved(); }, []);

  async function search(event) {
    event?.preventDefault();
    const term = query.trim();
    if (term.length < 2) { setError('Enter at least 2 characters to search.'); return; }
    setLoading(true); setError(''); setSelected(null); setWeather(null); setPlaces([]);
    try {
      const response = await apiRequest(`/api/v1/destinations/search?q=${encodeURIComponent(term)}`);
      setResults(response.data || []);
      if (!response.data?.length) setError('No destinations found. Try a city, region, or country name.');
    } catch (e) { setResults([]); setError(e.message || 'Destination search is temporarily unavailable.'); }
    finally { setLoading(false); }
  }

  async function choose(place) {
    const key = `${place.geonameId}:${Number(place.latitude).toFixed(4)}:${Number(place.longitude).toFixed(4)}`;
    setSelected(place);
    setError('');
    setWeatherError('');
    setPlacesError('');
    if (detailRequestRef.current.key === key && detailRequestRef.current.promise) {
      setDetailLoading(true);
      await detailRequestRef.current.promise;
      return;
    }
    setWeather(null);
    setPlaces([]);
    setDetailLoading(true);
    const request = Promise.allSettled([
      apiRequest(`/api/v1/destinations/weather?latitude=${place.latitude}&longitude=${place.longitude}`),
      apiRequest(`/api/v1/destinations/places?latitude=${place.latitude}&longitude=${place.longitude}`)
    ]).then(([weatherResult, placesResult]) => {
      if (weatherResult.status === 'fulfilled') setWeather(weatherResult.value.data);
      else setWeatherError(weatherResult.reason?.message || 'Weather is temporarily unavailable.');
      if (placesResult.status === 'fulfilled') setPlaces(placesResult.value.data?.places || []);
      else setPlacesError(placesResult.reason?.message || 'Nearby places are temporarily unavailable.');
    }).finally(() => setDetailLoading(false));
    detailRequestRef.current = { key, promise: request };
    await request;
  }

  async function toggleSaved(place) {
    const existing = saved.find(item => item.geonameId === place.geonameId);
    try {
      if (existing) {
        await apiRequest(`/api/v1/destinations/saved/${encodeURIComponent(existing.id)}`, { method: 'DELETE', body: '{}' });
        setSaved(current => current.filter(item => item.id !== existing.id));
      } else {
        const response = await apiRequest('/api/v1/destinations/saved', { method: 'POST', body: JSON.stringify(place) });
        setSaved(current => [response.data, ...current.filter(item => item.geonameId !== place.geonameId)]);
      }
    } catch (e) { setError(e.message || 'Could not update saved destinations.'); }
  }

  const categories = useMemo(() => ['all', ...new Set(places.map(place => place.type))], [places]);
  const visiblePlaces = category === 'all' ? places : places.filter(place => place.type === category);
  const isSaved = place => saved.some(item => item.geonameId === place.geonameId);
  const savedPlace = place => ({ geonameId: place.geonameId, name: place.name, admin1: place.admin1 || '', country: place.country || '', countryCode: place.countryCode || '', latitude: place.latitude, longitude: place.longitude });

  return <section className="section-block destination-discovery">
    <div className="section-heading"><div><p className="eyebrow">EXPLORE THE WORLD</p><h2>Discover destinations</h2><p className="muted">Search beyond the usual lists. Explore places, local highlights and weather before you plan.</p></div></div>
    <form className="destination-search-form" onSubmit={search}>
      <label className="sr-only" htmlFor="destination-query">Search destinations</label>
      <input id="destination-query" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search any city, region or country…" maxLength="100" />
      <button className="primary-btn" disabled={loading}>{loading ? 'Searching…' : 'Search destinations'}</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {results.length > 0 && <div className="destination-results"><div className="section-heading"><div><h3>Search results</h3><p className="muted">Choose a location to view its weather and nearby places.</p></div></div><div className="destination-result-grid">{results.map(place => <button type="button" key={place.geonameId} className={selected?.geonameId === place.geonameId ? 'destination-result is-selected' : 'destination-result'} onClick={() => choose(place)}><strong>{place.name}</strong><span>{[place.admin1, place.country].filter(Boolean).join(', ')}</span></button>)}</div></div>}
    {selected && <div className="destination-detail">
      <div className="destination-detail-heading"><div><p className="eyebrow">DESTINATION OVERVIEW</p><h2>{selected.name}</h2><p className="muted">{[selected.admin1, selected.country].filter(Boolean).join(', ')}</p></div><div className="destination-detail-actions"><button type="button" className="secondary-btn" onClick={() => toggleSaved(savedPlace(selected))}>{isSaved(selected) ? '♥ Saved' : '♡ Save destination'}</button><button type="button" className="primary-btn" onClick={() => onPlan(selected.name)}>Plan a trip</button></div></div>
      {detailLoading && <p className="muted" role="status">Loading destination details…</p>}
        <div className="destination-insights">
          <section className="destination-insight-card"><h3>Current weather</h3>{weather?.current ? <><p className="destination-temperature">{Math.round(weather.current.temperature_2m)}°C</p><strong>{condition(weather.current.weather_code)}</strong><p className="muted">Feels like {Math.round(weather.current.apparent_temperature)}°C · Humidity {weather.current.relative_humidity_2m}%</p><small>Weather data by Open-Meteo</small></> : <p className="muted">{weatherError || 'Current conditions unavailable.'}</p>}</section>
          <section className="destination-insight-card"><h3>7-day forecast</h3>{weather?.daily?.length ? <ul className="destination-forecast">{weather.daily.map(day => <li key={day.date}><span>{new Date(day.date+'T00:00:00').toLocaleDateString('en-IN',{weekday:'short',day:'numeric'})}</span><strong>{condition(day.code)}</strong><span>{Math.round(day.low)}° / {Math.round(day.high)}°</span></li>)}</ul> : <p className="muted">{weatherError || 'Forecast unavailable.'}</p>}</section>
        </div>
        <section className="destination-map-panel"><div className="section-heading"><div><h3>Explore the map</h3><p className="muted">Map data © OpenStreetMap contributors.</p></div></div><iframe title={`Map of ${selected.name}`} src={mapUrl(selected)} loading="lazy" referrerPolicy="no-referrer" /></section>
        <section className="destination-places-panel"><div className="section-heading"><div><h3>Nearby places</h3><p className="muted">Attractions and local points of interest from OpenStreetMap.</p></div></div>
          {categories.length > 1 && <div className="destination-filters"><label htmlFor="place-category">Filter places</label><select id="place-category" value={category} onChange={event => setCategory(event.target.value)}>{categories.map(item => <option key={item} value={item}>{item === 'all' ? 'All categories' : item.replaceAll('_',' ')}</option>)}</select></div>}
          {visiblePlaces.length ? <div className="destination-place-grid">{visiblePlaces.map(place => <article className="destination-place-card" key={place.id}><strong>{place.name}</strong><span>{String(place.type).replaceAll('_',' ')}</span><small>{place.latitude.toFixed(4)}, {place.longitude.toFixed(4)}</small></article>)}</div> : <p className="muted">{placesError || 'No named places were found in the nearby map data.'}</p>}
          <small>Places data © OpenStreetMap contributors. Availability and opening hours are not verified.</small>
        </section>
    </div>}
    <section className="saved-destinations-panel"><div className="section-heading"><div><h2>Saved destinations</h2><p className="muted">Your personal shortlist for future trips.</p></div></div>{savedLoading ? <p className="muted">Loading saved destinations…</p> : saved.length ? <div className="saved-destination-grid">{saved.map(place => <article className="saved-destination-card" key={place.id}><button type="button" className="saved-destination-open" onClick={() => { setQuery(place.name); setResults([place]); choose(place); }}>{place.name}<small>{[place.admin1, place.country].filter(Boolean).join(', ')}</small></button><button type="button" className="text-btn" onClick={() => toggleSaved(place)}>Remove</button></article>)}</div> : <p className="muted">No saved destinations yet. Search for a place and save it to your list.</p>}</section>
  </section>;
}


import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../services/api.js';

const condition = code =>
  code === 0 ? 'Clear' :
  [1, 2, 3].includes(code) ? 'Partly cloudy' :
  [45, 48].includes(code) ? 'Fog' :
  [51, 53, 55, 56, 57].includes(code) ? 'Drizzle' :
  [61, 63, 65, 66, 67, 80, 81, 82].includes(code) ? 'Rain' :
  [71, 73, 75, 77, 85, 86].includes(code) ? 'Snow' :
  [95, 96, 99].includes(code) ? 'Thunderstorm' :
  'Forecast';

const mapUrl = place =>
  `https://www.openstreetmap.org/export/embed.html?bbox=${place.longitude - 0.18}%2C${place.latitude - 0.12}%2C${place.longitude + 0.18}%2C${place.latitude + 0.12}&layer=mapnik&marker=${place.latitude}%2C${place.longitude}`;

export default function DiscoverDestinations({ onPlan, initialDestination = '' }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [weather, setWeather] = useState(null);
  const [saved, setSaved] = useState([]);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [weatherError, setWeatherError] = useState('');
  const [savedLoading, setSavedLoading] = useState(true);

  const detailRequestRef = useRef({ key: '', promise: null });

  // Load saved destinations
  async function loadSaved() {
    setSavedLoading(true);

    try {
      const response = await apiRequest('/api/v1/destinations/saved');
      setSaved(response.data || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setSavedLoading(false);
    }
  }

  useEffect(() => {
    loadSaved();
  }, []);

  // Search destinations
  async function search(event) {
    event?.preventDefault();

    const term = query.trim();

    if (term.length < 2) {
      setError('Enter at least 2 characters to search.');
      return;
    }

    setLoading(true);
    setError('');

    // Reset previously selected destination
    setSelected(null);
    setWeather(null);
    setWeatherError('');

    try {
      const response = await apiRequest(
        `/api/v1/destinations/search?q=${encodeURIComponent(term)}`
      );

      setResults(response.data || []);

      if (!response.data?.length) {
        setError('No destinations found. Try a city, region, or country name.');
      }
    } catch (e) {
      setResults([]);
      setError(e.message || 'Destination search is temporarily unavailable.');
    } finally {
      setLoading(false);
    }
  }

  // Select destination
  async function choose(place) {
    const key = `${place.geonameId}:${Number(place.latitude).toFixed(4)}:${Number(place.longitude).toFixed(4)}`;

    // Show selected destination
    setSelected(place);

    // Hide all search results after selection
    setResults([]);

    setError('');
    setWeatherError('');

    if (
      detailRequestRef.current.key === key &&
      detailRequestRef.current.promise
    ) {
      setDetailLoading(true);
      await detailRequestRef.current.promise;
      return;
    }

    setWeather(null);
    setDetailLoading(true);

    const request = apiRequest(
      `/api/v1/destinations/weather?latitude=${place.latitude}&longitude=${place.longitude}`
    )
      .then(response => setWeather(response.data))
      .catch(error =>
        setWeatherError(
          error.message || 'Weather is temporarily unavailable.'
        )
      )
      .finally(() => setDetailLoading(false));

    detailRequestRef.current = { key, promise: request };

    await request;
  }

  // Preserve GitHub's initialDestination functionality
  const initialDestinationRef = useRef('');

  useEffect(() => {
    const term = String(initialDestination || '').trim();

    if (term.length < 2 || initialDestinationRef.current === term) return;

    initialDestinationRef.current = term;
    setQuery(term);
    setLoading(true);
    setError('');

    apiRequest(`/api/v1/destinations/search?q=${encodeURIComponent(term)}`)
      .then(response => {
        const places = response.data || [];

        setResults(places);

        if (places.length) {
          choose(places[0]);
        } else {
          setError(
            'No matching destination was found. Try searching for it manually.'
          );
        }
      })
      .catch(error =>
        setError(error.message || 'Destination search is temporarily unavailable.')
      )
      .finally(() => setLoading(false));

  }, [initialDestination]);

  // Save or remove destination
  async function toggleSaved(place) {
    const existing = saved.find(
      item => item.geonameId === place.geonameId
    );

    try {
      if (existing) {
        await apiRequest(
          `/api/v1/destinations/saved/${encodeURIComponent(existing.id)}`,
          { method: 'DELETE', body: '{}' }
        );

        setSaved(current =>
          current.filter(item => item.id !== existing.id)
        );
      } else {
        const response = await apiRequest(
          '/api/v1/destinations/saved',
          {
            method: 'POST',
            body: JSON.stringify(place)
          }
        );

        setSaved(current => [
          response.data,
          ...current.filter(
            item => item.geonameId !== place.geonameId
          )
        ]);
      }
    } catch (e) {
      setError(e.message || 'Could not update saved destinations.');
    }
  }

  const isSaved = place =>
    saved.some(item => item.geonameId === place.geonameId);

  const savedPlace = place => ({
    geonameId: place.geonameId,
    name: place.name,
    admin1: place.admin1 || '',
    country: place.country || '',
    countryCode: place.countryCode || '',
    latitude: place.latitude,
    longitude: place.longitude
  });

  return (
    <section className="section-block destination-discovery">

      {/* Page Heading */}
      <div className="section-heading">
        <div>
          <p className="eyebrow">EXPLORE THE WORLD</p>
          <h2>Discover destinations</h2>
          <p className="muted">
            Search any destination and check its weather before you plan.
          </p>
        </div>
      </div>

      {/* Search Form */}
      <form className="destination-search-form" onSubmit={search}>
        <label className="sr-only" htmlFor="destination-query">
          Search destinations
        </label>

        <input
          id="destination-query"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Search any city, region or country…"
          maxLength="100"
        />

        <button className="primary-btn" disabled={loading}>
          {loading ? 'Searching…' : 'Search destinations'}
        </button>
      </form>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {/* Search Results - Disappear after selection */}
      {results.length > 0 && !selected && (
        <div className="destination-results">

          <div className="section-heading">
            <div>
              <h3>Search results</h3>
              <p className="muted">
                Choose a location to view its weather.
              </p>
            </div>
          </div>

          <div className="destination-result-grid">
            {results.map(place => (
              <button
                type="button"
                key={place.geonameId}
                className="destination-result"
                onClick={() => choose(place)}
              >
                <strong>{place.name}</strong>

                <span>
                  {[place.admin1, place.country]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Selected Destination Overview */}
      {selected && (
        <div className="destination-detail">

          <div className="destination-detail-heading">

            <div>
              <p className="eyebrow">DESTINATION OVERVIEW</p>

              <h2>{selected.name}</h2>

              <p className="muted">
                {[selected.admin1, selected.country]
                  .filter(Boolean)
                  .join(', ')}
              </p>
            </div>

            <div className="destination-detail-actions">

              <button
                type="button"
                className="secondary-btn"
                onClick={() => toggleSaved(savedPlace(selected))}
              >
                {isSaved(selected) ? '♥ Saved' : '♡ Save destination'}
              </button>

              <button
                type="button"
                className="primary-btn"
                onClick={() => onPlan(selected.name)}
              >
                Plan a trip
              </button>

            </div>
          </div>

          {detailLoading && (
            <p className="muted" role="status">
              Loading destination details…
            </p>
          )}

          {/* Weather and Forecast */}
          <div className="destination-insights">

            {/* Current Weather */}
            <section className="destination-insight-card">
              <h3>Current weather</h3>

              {weather?.current ? (
                <>
                  <p className="destination-temperature">
                    {Math.round(weather.current.temperature_2m)}°C
                  </p>

                  <strong>
                    {condition(weather.current.weather_code)}
                  </strong>

                  <p className="muted">
                    Feels like {Math.round(weather.current.apparent_temperature)}°C
                    {' · '}
                    Humidity {weather.current.relative_humidity_2m}%
                  </p>

                  <small>Weather data by Open-Meteo</small>
                </>
              ) : (
                <p className="muted">
                  {weatherError || 'Current conditions unavailable.'}
                </p>
              )}
            </section>

            {/* 7-Day Forecast */}
            <section className="destination-insight-card">
              <h3>7-day forecast</h3>

              {weather?.daily?.length ? (
                <ul className="destination-forecast">
                  {weather.daily.map(day => (
                    <li key={day.date}>

                      <span>
                        {new Date(day.date + 'T00:00:00')
                          .toLocaleDateString('en-IN', {
                            weekday: 'short',
                            day: 'numeric'
                          })}
                      </span>

                      <strong>{condition(day.code)}</strong>

                      <span>
                        {Math.round(day.low)}° / {Math.round(day.high)}°
                      </span>

                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">
                  {weatherError || 'Forecast unavailable.'}
                </p>
              )}
            </section>

          </div>

          {/* Destination Map */}
          <section className="destination-map-panel">

            <div className="section-heading">
              <div>
                <h3>Explore the map</h3>
                <p className="muted">
                  Map data © OpenStreetMap contributors.
                </p>
              </div>
            </div>

            <iframe
              title={`Map of ${selected.name}`}
              src={mapUrl(selected)}
              loading="lazy"
              referrerPolicy="no-referrer"
            />

          </section>

        </div>
      )}

      {/* Saved Destinations */}
      <section className="saved-destinations-panel">

        <div className="section-heading">
          <div>
            <h2>Saved destinations</h2>
            <p className="muted">
              Your personal shortlist for future trips.
            </p>
          </div>
        </div>

        {savedLoading ? (
          <p className="muted">Loading saved destinations…</p>
        ) : saved.length ? (

          <div className="saved-destination-grid">

            {saved.map(place => (
              <article
                className="saved-destination-card"
                key={place.id}
              >

                <button
                  type="button"
                  className="saved-destination-open"
                  onClick={() => {
                    setQuery(place.name);
                    setResults([]);
                    choose(place);
                  }}
                >
                  {place.name}

                  <small>
                    {[place.admin1, place.country]
                      .filter(Boolean)
                      .join(', ')}
                  </small>
                </button>

                <button
                  type="button"
                  className="text-btn"
                  onClick={() => toggleSaved(place)}
                >
                  Remove
                </button>

              </article>
            ))}

          </div>

        ) : (
          <p className="muted">
            No saved destinations yet. Search for a place and save it to your list.
          </p>
        )}

      </section>

    </section>
  );
}

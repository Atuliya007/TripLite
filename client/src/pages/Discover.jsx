import { useEffect, useState } from 'react';
import { apiRequest } from '../services/api.js';

function Avatar({ person }) {
  return <span className="people-avatar">{person.profileImage ? <img src={person.profileImage} alt="" /> : (person.name || '?').charAt(0).toUpperCase()}</span>;
}

export default function Discover({ onCountChange }) {
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const query = search.trim();
    if (!query) { setPeople([]); setPage(1); setPages(1); setLoading(false); setError(''); return undefined; }
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true); setError('');
      try {
        const result = await apiRequest(`/api/v1/users/discover?search=${encodeURIComponent(query)}&page=${page}&limit=12`);
        if (active) { setPeople(result.data.users); setPages(result.data.pages); }
      } catch (e) { if (active) { setPeople([]); setError(e.message); } }
      finally { if (active) setLoading(false); }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, page]);

  async function send(person) {
    setError('');
    try {
      const result = await apiRequest('/api/v1/invitations', { method: 'POST', body: JSON.stringify({ receiverId: person.id }) });
      setPeople(current => current.map(item => item.id === person.id ? { ...item, status: 'sent', invitationId: result.data.id } : item));
      onCountChange();
    } catch (e) { setError(e.message); }
  }

  async function accept(person) {
    setError('');
    try {
      await apiRequest(`/api/v1/invitations/${encodeURIComponent(person.invitationId)}/accept`, { method: 'PATCH', body: '{}' });
      setPeople(current => current.map(item => item.id === person.id ? { ...item, status: 'connected' } : item));
      onCountChange();
    } catch (e) { setError(e.message); }
  }

  return <section className="section-block people-page">
    <div className="section-heading"><div><h2>Discover people</h2><p className="muted">Find other TripLite travellers by name or username.</p></div></div>
    <label className="people-search-label" htmlFor="discover-search">Search travellers</label>
    <input id="discover-search" className="people-search" type="search" value={search} maxLength="80" placeholder="Search by name or username" onChange={event => { setSearch(event.target.value); setPage(1); }} />
    {error && <p className="people-error" role="alert">{error}</p>}
    {loading && <p className="muted" role="status">Searching…</p>}
    {!search.trim() && <div className="empty-state"><h3>Start with a search</h3><p>Enter a traveller’s name or username to find them.</p></div>}
    {search.trim() && !loading && !error && people.length === 0 && <div className="empty-state"><h3>No travellers found</h3><p>Try a different name or username.</p></div>}
    {people.length > 0 && <div className="people-grid">{people.map(person => <article className="people-card" key={person.id}>
      <Avatar person={person} /><div className="people-identity"><h3>{person.name}</h3><p>@{person.username}</p></div>
      {person.status === 'connected' ? <span className="people-status">Connected</span>
        : person.status === 'sent' ? <button className="secondary-btn" disabled>Invitation sent</button>
        : person.status === 'received' ? <button className="primary-btn" onClick={() => accept(person)}>Accept invitation</button>
        : <button className="primary-btn" onClick={() => send(person)}>Send invitation</button>}
    </article>)}</div>}
    {pages > 1 && <div className="people-pagination"><button className="secondary-btn" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page} of {pages}</span><button className="secondary-btn" disabled={page >= pages || loading} onClick={() => setPage(value => value + 1)}>Next</button></div>}
  </section>;
}

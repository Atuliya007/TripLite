import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../services/api.js';

function Avatar({ person }) {
  return <span className="people-avatar">{person.profileImage ? <img src={person.profileImage} alt="" /> : (person.name || '?').charAt(0).toUpperCase()}</span>;
}

export default function Invitations({ onCountChange }) {
  const [tab, setTab] = useState('received');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const result = await apiRequest(`/api/v1/invitations/${tab}`); setItems(result.data); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [tab]);
  useEffect(() => { load(); }, [load]);

  async function transition(item, action) {
    setError('');
    try {
      await apiRequest(`/api/v1/invitations/${encodeURIComponent(item.id)}/${action}`, { method: 'PATCH', body: '{}' });
      await load(); onCountChange();
    } catch (e) { setError(e.message); }
  }

  return <section className="section-block people-page">
    <div className="section-heading"><div><h2>Invitations</h2><p className="muted">Manage the people you connect with on TripLite.</p></div></div>
    <div className="people-tabs" role="tablist" aria-label="Invitation type">
      <button role="tab" aria-selected={tab === 'received'} className={tab === 'received' ? 'active' : ''} onClick={() => setTab('received')}>Received</button>
      <button role="tab" aria-selected={tab === 'sent'} className={tab === 'sent' ? 'active' : ''} onClick={() => setTab('sent')}>Sent</button>
    </div>
    {error && <p className="people-error" role="alert">{error}</p>}
    {loading && <p className="muted" role="status">Loading invitations…</p>}
    {!loading && !error && items.length === 0 && <div className="empty-state"><h3>{tab === 'received' ? 'No pending invitations' : 'No sent invitations yet'}</h3><p>{tab === 'received' ? 'New invitations from travellers will appear here.' : 'Invitations you send will appear here.'}</p></div>}
    {!loading && items.length > 0 && <div className="people-grid">{items.map(item => {
      const person = item.user;
      return <article className="people-card" key={item.id}><Avatar person={person} /><div className="people-identity"><h3>{person.name}</h3><p>@{person.username}</p></div>
        {tab === 'received' ? <div className="people-actions"><button className="primary-btn" onClick={() => transition(item, 'accept')}>Accept</button><button className="secondary-btn" onClick={() => transition(item, 'reject')}>Decline</button></div>
          : <div className="people-actions">{item.status === 'pending' ? <><span className="people-status">Pending</span><button className="secondary-btn" onClick={() => transition(item, 'cancel')}>Cancel</button></> : <span className="people-status">{item.status.charAt(0).toUpperCase() + item.status.slice(1)}</span>}</div>}
      </article>;
    })}</div>}
  </section>;
}

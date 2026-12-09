import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { apiRequest, refreshCsrf, setCsrfToken } from './services/api.js';
import Discover from './pages/Discover.jsx';
import DiscoverDestinations from './pages/DiscoverDestinations.jsx';
import Invitations from './pages/Invitations.jsx';
import Calendar from './pages/Calendar.jsx';
import { isFinalItemCompletion } from './pages/checklistModel.mjs';
import { calculateTripBudget, shouldShowBudgetAlert } from './pages/budgetModel.mjs';

const NAV = [
  ['/dashboard', '▦', 'Dashboard'], ['/trips', '▣', 'My Trips'],
  ['/calendar', '▦', 'Calendar'], ['/checklist', '✓', 'Packing Checklist'], ['/expenses', '₹', 'Expenses'],
  ['/discover', '⌕', 'Discover People'], ['/discover-destinations', '✦', 'Destinations'], ['/invitations', '↗', 'Invitations'],
];
const currency = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value) || 0);
const dateLabel = value => value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date not set';
const appTimeZone = import.meta.env.VITE_APP_TIME_ZONE || 'Asia/Kolkata';
const todayDateKey = () => { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: appTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()); const values = Object.fromEntries(parts.map(part => [part.type, part.value])); return `${values.year}-${values.month}-${values.day}`; };
const weatherCondition = code => code === 0 ? 'Clear' : [1, 2, 3].includes(code) ? 'Partly cloudy' : [45, 48].includes(code) ? 'Fog' : [51, 53, 55, 56, 57].includes(code) ? 'Drizzle' : [61, 63, 65, 66, 67, 80, 81, 82].includes(code) ? 'Rain' : [71, 73, 75, 77, 85, 86].includes(code) ? 'Snow' : [95, 96, 99].includes(code) ? 'Thunderstorm' : 'Forecast';
const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
const userKey = (kind, id, trip = '') => kind === 'packing' ? `triplite-user:${encodeURIComponent(id)}:packing:${encodeURIComponent(trip)}` : `triplite-user:${encodeURIComponent(id)}:expenses`;
const readArray = key => { try { const value = JSON.parse(localStorage.getItem(key)); return Array.isArray(value) ? value : []; } catch { return []; } };

function Auth({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  async function submit(event) {
    event.preventDefault(); setError(''); setBusy(true);
    const form = event.currentTarget;
    const data = new FormData(form);
    const registering = mode === 'register';
    if (registering && data.get('password') !== data.get('passwordConfirmation')) { setError('Passwords do not match.'); setBusy(false); return; }
    try {
      await refreshCsrf();
      const result = await apiRequest(`/api/v1/auth/${registering ? 'register' : 'login'}`, {
        method: 'POST', body: registering ? data : JSON.stringify(Object.fromEntries(data.entries())),
      });
      setCsrfToken(result.csrfToken);
      await onAuthenticated(result.user);
    } catch (e) { setError(e.message || 'Could not sign in. Please try again.'); }
    finally { setBusy(false); }
  }
  return <section className={`auth-screen ${mode === 'register' ? 'is-registering' : ''}`}><div className="auth-layout">
    <div className="auth-story"><p className="auth-brand-mark">✦ TripLite</p><p className="auth-story-kicker">A LITTLE CLOSER TO EVERYWHERE</p><p className="auth-story-title">Your next adventure starts here.</p><p className="auth-story-copy">Bring your trips, budgets, and travel essentials together in one calm space.</p></div>
    <div className="auth-card"><p className="eyebrow">YOUR TRAVEL SPACE</p><h1>Welcome to TripLite</h1><p className="muted">Sign in or create an account to bring your travel plans together.</p>
      <div className="auth-switch"><button type="button" className={`text-btn ${mode === 'login' ? 'active' : ''}`} onClick={() => { setMode('login'); setError(''); }}>Sign in</button><button type="button" className={`text-btn ${mode === 'register' ? 'active' : ''}`} onClick={() => { setMode('register'); setError(''); }}>Create account</button></div>
      <form className="auth-form" onSubmit={submit}>
        {mode === 'register' && <label>Name<input name="name" autoComplete="name" maxLength="80" required /></label>}
        <label>Email<input name="email" type="email" autoComplete="email" maxLength="254" required /></label>
        <label>Password<span className="password-field"><input name="password" type={passwordVisible ? 'text' : 'password'} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={mode === 'register' ? 12 : undefined} maxLength="72" required /><button type="button" className="password-toggle" aria-label={passwordVisible ? 'Hide password' : 'Show password'} onClick={() => setPasswordVisible(value => !value)}>{passwordVisible ? 'Hide' : 'Show'}</button></span></label>
        {mode === 'register' && <><small className="muted">Use at least 12 characters (maximum 72 UTF-8 bytes).</small><label>Confirm password<span className="password-field"><input name="passwordConfirmation" type={passwordVisible ? 'text' : 'password'} autoComplete="new-password" minLength="12" maxLength="72" required /><button type="button" className="password-toggle" aria-label={passwordVisible ? 'Hide password' : 'Show password'} onClick={() => setPasswordVisible(value => !value)}>{passwordVisible ? 'Hide' : 'Show'}</button></span></label><label>Profile picture (optional)<input name="profileImage" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={e => { if (preview) URL.revokeObjectURL(preview); setPreview(e.target.files?.[0] ? URL.createObjectURL(e.target.files[0]) : ''); }} /></label><small className="muted">JPEG, PNG, WebP or GIF. Maximum 2 MB.</small>{preview && <img className="profile-image-preview" src={preview} alt="Profile picture preview" />}</>}
        <button className="primary-btn full-width" disabled={busy}>{busy ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Sign in'}</button>
      </form><p className="form-error" role="alert">{error}</p>
    </div>
  </div></section>;
}

function TripCard({ trip, expenses, onEdit, onDelete }) {
  const spent = expenses.filter(e => e.tripId === trip.id).reduce((sum, e) => sum + Number(e.amount), 0);
  const over = spent > trip.budget;
  return <article className="trip-card"><div className="trip-card-content"><span className="trip-destination">{trip.destination}</span><div className="trip-card-title"><h3>{trip.name}</h3>{over && <span className="budget-alert-dot" title="Over budget" />}</div><p className="muted">{dateLabel(trip.startDate)} – {dateLabel(trip.endDate)}</p><p>{trip.travellers} traveller(s)</p><div className="trip-card-footer"><span>Budget: <strong>{currency(trip.budget)}</strong></span><span>Spent: <strong>{currency(spent)}</strong></span></div><p className={`trip-budget-status ${over ? 'is-over-budget' : ''}`}>{over ? `Over budget by ${currency(spent - trip.budget)}` : `Remaining: ${currency(trip.budget - spent)}`}</p><div className="trip-card-actions"><Link className="text-btn" to={`/discover-destinations?destination=${encodeURIComponent(trip.destination)}`}>More info</Link>{(trip.isOwner || trip.accessRole === 'editor') && <button className="text-btn" onClick={() => onEdit(trip)}>Edit</button>}{trip.isOwner && <button className="text-btn" onClick={() => onDelete(trip)}>Delete trip</button>}</div></div></article>;
}

function Empty({ title, children }) { return <div className="empty-state"><span>🧳</span><h3>{title}</h3><p>{children}</p></div>; }

function App() {
  const location = useLocation(); const navigate = useNavigate();
  const [user, setUser] = useState(null); const [trips, setTrips] = useState([]);
  const [invitationCount, setInvitationCount] = useState(0);
  const [expenses, setExpenses] = useState([]); const [packing, setPacking] = useState([]); const [allPacking, setAllPacking] = useState([]);
  const [expenseLoadState, setExpenseLoadState] = useState('loading');
  const [packingTrip, setPackingTrip] = useState(''); const [filter, setFilter] = useState('all');
  const [toast, setToast] = useState(''); const [tripModal, setTripModal] = useState(null); const [profileOpen, setProfileOpen] = useState(false);
  const [error, setError] = useState('');
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const path = location.pathname;
  const activeView = NAV.some(([route]) => route === path) ? path : path.startsWith('/trips/') ? '/trips' : '/dashboard';
  const title = path.startsWith('/trips/') ? 'Trip Details' : NAV.find(([route]) => route === activeView)?.[2] || 'Travel Dashboard';
  const notify = message => { setToast(message); window.setTimeout(() => setToast(''), 2600); };
  const syncTrips = useCallback(async () => {
    const result = await apiRequest('/api/v1/trips');
    const normalized = result.data.map(t => ({ ...t, id: String(t._id || t.id), startDate: String(t.startDate).slice(0, 10), endDate: String(t.endDate).slice(0, 10), travellers: Number(t.travellers), budget: Number(t.budget) }));
    setTrips(normalized);
    return normalized;
  }, []);
  const refreshInvitationCount = useCallback(async () => {
    try { const result = await apiRequest('/api/v1/invitations/count'); setInvitationCount(result.data.count); }
    catch { setInvitationCount(0); }
  }, []);
  const enterApp = useCallback(async currentUser => {
    setUser(currentUser);
    setExpenseLoadState('loading');
    refreshInvitationCount();
    const loadedTrips = await syncTrips();
    const ownedTrips = loadedTrips.filter(trip => trip.isOwner);
    const remembered = localStorage.getItem(`triplite-user:${encodeURIComponent(currentUser.id)}:selected-packing-trip`);
    const selectedTrip = ownedTrips.some(t => t.id === remembered) ? remembered : (ownedTrips[0]?.id || '');
    setPackingTrip(selectedTrip);
    let [expenseResult, packingResult] = await Promise.all([apiRequest('/api/v1/expenses'), apiRequest('/api/v1/checklist')]).catch(error => { setExpenseLoadState('error'); throw error; });
    const migrationKey = `triplite-user:${encodeURIComponent(currentUser.id)}:mongo-migrated`;
    if (!localStorage.getItem(migrationKey)) {
      const oldExpenses = readArray(userKey('expenses', currentUser.id));
      const legacyPacking = readArray('triplite-packing');
      const existingExpenses = new Map();
      for (const item of expenseResult.data) {
        const signature = JSON.stringify([item.description, Number(item.amount), item.category, item.tripId || '']);
        existingExpenses.set(signature, (existingExpenses.get(signature) || 0) + 1);
      }
      for (const item of oldExpenses) {
        const description = String(item.description || '').trim(); const amount = Number(item.amount);
        if (!description || description.length > 100 || !Number.isFinite(amount) || amount < 0.01) continue;
        const validCategories = ['Transport', 'Accommodation', 'Food', 'Activities', 'Shopping', 'Other'];
        const category = validCategories.includes(item.category) ? item.category : 'Other';
        const signature = JSON.stringify([description, amount, category, ownedTrips.some(t => t.id === item.tripId) ? item.tripId : '']);
        const matches = existingExpenses.get(signature) || 0;
        if (matches) { existingExpenses.set(signature, matches - 1); continue; }
        await apiRequest('/api/v1/expenses', { method: 'POST', body: JSON.stringify({ description, amount, category, tripId: ownedTrips.some(t => t.id === item.tripId) ? item.tripId : '' }) });
      }
      const existingPacking = new Map();
      for (const item of packingResult.data) {
        const signature = JSON.stringify([String(item.tripId || item.trip), item.name, Boolean(item.packed), item.category || '']);
        existingPacking.set(signature, (existingPacking.get(signature) || 0) + 1);
      }
      for (const trip of ownedTrips) {
        for (const item of readArray(userKey('packing', currentUser.id, trip.id))) {
          if (!String(item.name || '').trim()) continue;
          const signature = JSON.stringify([trip.id, String(item.name).trim(), Boolean(item.packed), item.category || '']);
          const matches = existingPacking.get(signature) || 0;
          if (matches) { existingPacking.set(signature, matches - 1); continue; }
          await apiRequest('/api/v1/checklist', { method: 'POST', body: JSON.stringify({ name: String(item.name).trim().slice(0, 100), packed: Boolean(item.packed), category: typeof item.category === 'string' ? item.category.trim().slice(0, 60) : '', tripId: trip.id }) });
        }
      }
      if (!legacyPacking.length || loadedTrips.length > 0) localStorage.setItem(migrationKey, new Date().toISOString());
      [expenseResult, packingResult] = await Promise.all([apiRequest('/api/v1/expenses'), apiRequest('/api/v1/checklist')]).catch(error => { setExpenseLoadState('error'); throw error; });
    }
    setExpenses(expenseResult.data.map(item => ({ ...item, id: String(item._id), tripId: item.tripId || '' })));
    setExpenseLoadState('ready');
    const normalizedPacking = packingResult.data.map(item => ({ ...item, id: String(item._id), tripId: String(item.tripId || item.trip) }));
    setAllPacking(normalizedPacking);
    setPacking(selectedTrip ? normalizedPacking.filter(item => item.tripId === selectedTrip) : []);
    setUser(currentUser);
  }, [syncTrips, refreshInvitationCount]);
  useEffect(() => { refreshCsrf().then(() => apiRequest('/api/v1/auth/me')).then(result => enterApp(result.user)).catch(() => {}); }, [enterApp]);
  const reloadExpenses = useCallback(async () => {
    setExpenseLoadState('loading');
    try {
      const result = await apiRequest('/api/v1/expenses');
      setExpenses(result.data.map(item => ({ ...item, id: String(item._id), tripId: item.tripId || '' })));
      setExpenseLoadState('ready');
    } catch (error) {
      setExpenseLoadState('error');
      throw error;
    }
  }, []);
  const changePackingTrip = tripId => {
    if (tripId && !trips.some(trip => trip.id === tripId && trip.isOwner)) { notify('Packing checklists are available only for trips you own.'); return; }
    setPackingTrip(tripId);
    setPacking(tripId ? readArray(`triplite-user:${encodeURIComponent(user?.id || '')}:packing:${encodeURIComponent(tripId)}`) : []);
    if (tripId) apiRequest(`/api/v1/checklist?tripId=${encodeURIComponent(tripId)}`).then(result => setPacking(result.data.map(item => ({ ...item, id: String(item._id), tripId: String(item.tripId || item.trip) })))).catch(() => {});
    if (user && tripId) localStorage.setItem(`triplite-user:${encodeURIComponent(user.id)}:selected-packing-trip`, tripId);
  };
  useEffect(() => { if (user) localStorage.setItem(userKey('expenses', user.id), JSON.stringify(expenses)); }, [expenses, user]);
  useEffect(() => { if (user && packingTrip) localStorage.setItem(userKey('packing', user.id, packingTrip), JSON.stringify(packing)); }, [packing, packingTrip, user]);
  useEffect(() => {
    if (!user) return;
    const claimed = localStorage.getItem('triplite-legacy-import-claimed') || Object.keys(localStorage).some(key => key.startsWith('triplite-user:') && key.endsWith(':legacy-imported'));
    setLegacyAvailable(!claimed && (readArray('triplite-expenses').length > 0 || readArray('triplite-packing').length > 0));
  }, [user]);

  async function importLegacy() {
    if (!packingTrip) { notify('Create or select a trip before importing checklist items.'); return; }
    const oldExpenses = readArray('triplite-expenses'); const oldPacking = readArray('triplite-packing');
    const selectedTrip = trips.find(t => t.id === packingTrip);
    if (!window.confirm(`Import ${oldExpenses.length} expense(s) and ${oldPacking.length} packing item(s) for ${user.name}? Packing items will be assigned to “${selectedTrip?.name || 'the selected trip'}”. Original browser data will remain in place.`)) return;
    try {
      for (const item of oldExpenses) {
        const amount = Number(item.amount); if (!String(item.description || '').trim() || amount < 0.01) continue;
        const categories = ['Transport', 'Accommodation', 'Food', 'Activities', 'Shopping', 'Other'];
        await apiRequest('/api/v1/expenses', { method: 'POST', body: JSON.stringify({ description: String(item.description).trim(), amount, category: categories.includes(item.category) ? item.category : 'Other', tripId: trips.some(t => t.id === item.tripId) ? item.tripId : '' }) });
      }
      for (const item of oldPacking) {
        const name = String(item.name || '').trim(); if (!name) continue;
        await apiRequest('/api/v1/checklist', { method: 'POST', body: JSON.stringify({ name, packed: Boolean(item.packed), category: typeof item.category === 'string' ? item.category.slice(0, 60) : '', tripId: packingTrip }) });
      }
      const [expenseResult, packingResult] = await Promise.all([apiRequest('/api/v1/expenses'), apiRequest('/api/v1/checklist')]);
      setExpenses(expenseResult.data.map(item => ({ ...item, id: String(item._id), tripId: item.tripId || '' })));
      const allItems = packingResult.data.map(item => ({ ...item, id: String(item._id), tripId: String(item.tripId || item.trip) }));
      setAllPacking(allItems); setPacking(allItems.filter(item => item.tripId === packingTrip));
    } catch (e) { notify(e.message || 'Could not import the old browser data.'); return; }
    const importedAt = new Date().toISOString();
    localStorage.setItem(`triplite-user:${encodeURIComponent(user.id)}:legacy-imported`, importedAt);
    localStorage.setItem('triplite-legacy-import-claimed', importedAt);
    setLegacyAvailable(false); notify('Existing browser data imported. The original copy was preserved.');
  }

  async function logout() {
    try { await apiRequest('/api/v1/auth/logout', { method: 'POST', body: '{}' }); } catch (e) { notify(e.message); return; }
    setUser(null); setTrips([]); setExpenses([]); setExpenseLoadState('loading'); setPacking([]); setAllPacking([]); setInvitationCount(0); navigate('/dashboard'); await refreshCsrf().catch(() => {});
  }
  async function saveTrip(event) {
    event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
    setError(''); if (data.endDate < data.startDate) { setError('End date cannot be before start date.'); return; }
    const todayKey = todayDateKey();
    if (!tripModal?.id && data.startDate < todayKey) { window.alert('Past dates cannot be selected for a new trip.'); return; }
    if (tripModal?.id && ((data.startDate < todayKey && data.startDate !== tripModal.startDate) || (data.endDate < todayKey && data.endDate !== tripModal.endDate))) { window.alert('Past dates cannot be selected for a new trip.'); return; }
    const editing = tripModal?.id;
    try {
      const result = await apiRequest(editing ? `/api/v1/trips/${encodeURIComponent(editing)}` : '/api/v1/trips', { method: editing ? 'PUT' : 'POST', body: JSON.stringify({ ...data, travellers: Number(data.travellers), budget: Number(data.budget) }) });
      const saved = { ...result.data, id: String(result.data._id || result.data.id), startDate: String(result.data.startDate).slice(0, 10), endDate: String(result.data.endDate).slice(0, 10) };
      setTrips(prev => editing ? prev.map(t => t.id === editing ? saved : t) : [saved, ...prev]); setTripModal(null); notify(editing ? 'Trip updated.' : 'Trip saved to MongoDB.');
    } catch (e) { setError(e.message); }
  }
  async function saveProfile(event) {
    event.preventDefault();
    try { const result = await apiRequest('/api/v1/auth/profile', { method: 'PUT', body: new FormData(event.currentTarget) }); setUser(result.user); setProfileOpen(false); notify('Profile updated.'); }
    catch (e) { notify(e.message || 'Could not update your profile.'); }
  }
  async function deleteTrip(trip) {
    if (!window.confirm(`Delete “${trip.name}”?`)) return;
    try { await apiRequest(`/api/v1/trips/${encodeURIComponent(trip.id)}`, { method: 'DELETE', body: '{}' }); setTrips(prev => prev.filter(t => t.id !== trip.id)); setAllPacking(prev => prev.filter(item => item.tripId !== trip.id)); setExpenses(prev => prev.map(item => item.tripId === trip.id ? { ...item, tripId: '' } : item)); if (packingTrip === trip.id) { setPackingTrip(''); setPacking([]); } notify('Trip deleted.'); }
    catch (e) { notify(e.message); }
  }
  async function addPackingItem(values) {
    try {
      const result = await apiRequest('/api/v1/checklist', { method: 'POST', body: JSON.stringify({ ...values, tripId: packingTrip }) });
      const saved = { ...result.data, id: String(result.data._id), tripId: String(result.data.tripId || result.data.trip) };
      setPacking(prev => [...prev, saved]); setAllPacking(prev => [...prev, saved]);
    } catch (e) { notify(e.message); throw e; }
  }
  async function updatePackingItem(id, updates) {
    try {
      const result = await apiRequest(`/api/v1/checklist/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(updates) });
      const saved = { ...result.data, id: String(result.data._id), tripId: String(result.data.tripId || result.data.trip) };
      setPacking(prev => prev.map(item => item.id === id ? saved : item)); setAllPacking(prev => prev.map(item => item.id === id ? saved : item));
    } catch (e) { notify(e.message); throw e; }
  }
  async function deletePackingItem(id) {
    try {
      await apiRequest(`/api/v1/checklist/${encodeURIComponent(id)}`, { method: 'DELETE', body: '{}' });
      setPacking(prev => prev.filter(item => item.id !== id)); setAllPacking(prev => prev.filter(item => item.id !== id));
    } catch (e) { notify(e.message); throw e; }
  }
  async function saveExpenseItem(values) {
    try {
      const result = await apiRequest(values.id ? `/api/v1/expenses/${encodeURIComponent(values.id)}` : '/api/v1/expenses', {
        method: values.id ? 'PUT' : 'POST', body: JSON.stringify(values),
      });
      const saved = { ...result.data, id: String(result.data._id), tripId: result.data.tripId || '' };
      setExpenses(prev => values.id ? prev.map(item => item.id === values.id ? saved : item) : [saved, ...prev]);
    } catch (e) { notify(e.message); throw e; }
  }
  async function deleteExpenseItem(id) {
    try { await apiRequest(`/api/v1/expenses/${encodeURIComponent(id)}`, { method: 'DELETE', body: '{}' }); setExpenses(prev => prev.filter(item => item.id !== id)); }
    catch (e) { notify(e.message); throw e; }
  }
  const packingStats = useMemo(() => { const count = allPacking.length; const done = allPacking.filter(item => item.packed).length; return { count, done, pct: count ? Math.round(done / count * 100) : 0 }; }, [allPacking]);

  if (!user) return <Auth onAuthenticated={enterApp} />;
  return <div className="app-shell"><aside className="sidebar"><Link className="brand" to="/dashboard">✈ TripLite</Link><p className="nav-heading">MENU</p><nav aria-label="Main navigation">{NAV.map(([route, icon, label]) => <Link key={route} className={`nav-link ${activeView === route ? 'active' : ''}`} aria-current={activeView === route ? 'page' : undefined} to={route}>{icon} {label}{route === '/invitations' && invitationCount > 0 && <span className="invitation-badge" aria-label={`${invitationCount} pending invitations`}>{invitationCount > 99 ? '99+' : invitationCount}</span>}</Link>)}</nav><div className="sidebar-bottom"><button className="avatar" type="button" onClick={() => setProfileOpen(true)} aria-label={`Edit ${user.name}'s profile`}>{user.profileImage ? <img src={user.profileImage} alt="" /> : user.name.charAt(0).toUpperCase()}</button><button className="profile-user" type="button" onClick={() => setProfileOpen(true)}><strong>{user.name}</strong><small>{user.email}</small></button></div></aside>
    <main className="main-content"><header className="topbar"><div><p className="eyebrow">YOUR NEXT ADVENTURE STARTS HERE</p><h1>{title}</h1><p className="muted">Plan less. Explore more.</p></div><div className="topbar-actions">{activeView !== '/checklist' && activeView !== '/expenses' && <button className="primary-btn" onClick={() => setTripModal({})}>+ Create a trip</button>}<button className="text-btn" onClick={logout}>Sign out</button></div></header>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard trips={trips} expenses={expenses} packingStats={packingStats} create={destination => setTripModal({ destination })} viewTrips={() => navigate('/trips')} onEdit={t => setTripModal(t)} onDelete={deleteTrip} />} />
        <Route path="/calendar" element={<Calendar trips={trips} refreshTrips={syncTrips} />} />
        <Route path="/trips/:tripId" element={<TripDetailsPage trips={trips} onEdit={setTripModal} onDelete={deleteTrip} />} />
        <Route path="/trips" element={<section className="section-block"><div className="section-heading"><div><h2>All your trips</h2><p className="muted">Manage your planned adventures.</p></div></div><div className="trips-grid">{trips.length ? trips.map(t => <TripCard key={t.id} trip={t} expenses={expenses} onEdit={setTripModal} onDelete={deleteTrip} />) : <Empty title="No trips yet">Create a trip to start planning your next adventure.</Empty>}</div></section>} />
        <Route path="/checklist" element={<Checklist trips={trips.filter(trip => trip.isOwner)} packingTrip={packingTrip} setPackingTrip={changePackingTrip} packing={packing} setPacking={setPacking} onAdd={addPackingItem} onUpdate={updatePackingItem} onDelete={deletePackingItem} hasLegacy={legacyAvailable} importLegacy={importLegacy} />} />
        <Route path="/expenses" element={<Expenses trips={trips.filter(trip => trip.isOwner)} expenses={expenses} userId={user.id} loadState={expenseLoadState} reloadExpenses={reloadExpenses} onSave={saveExpenseItem} onDelete={deleteExpenseItem} filter={filter} setFilter={setFilter} />} />
        <Route path="/discover" element={<Discover onCountChange={refreshInvitationCount} />} />
        <Route path="/discover-destinations" element={<DiscoverDestinations initialDestination={new URLSearchParams(location.search).get('destination') || ''} onPlan={destination => setTripModal({ destination })} />} />
        <Route path="/invitations" element={<Invitations onCountChange={refreshInvitationCount} />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes><footer>Made for curious travellers · TripLite</footer>
    </main>{toast && <div className="toast show" role="status">{toast}</div>}
    {tripModal && <TripDialog trip={tripModal} error={error} close={() => { setTripModal(null); setError(''); }} save={saveTrip} />}
    {profileOpen && <ProfileDialog user={user} onClose={() => setProfileOpen(false)} onSave={saveProfile} />}
    <TravelQuote />
  </div>;
}

function ProfileDialog({ user, onClose, onSave }) {
  return <div className="dialog-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}><section className="trip-dialog profile-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-title"><div className="dialog-heading"><div><p className="eyebrow">YOUR TRAVEL IDENTITY</p><h2 id="profile-title">Profile</h2></div><button className="text-btn" type="button" onClick={onClose} aria-label="Close profile">×</button></div><form onSubmit={onSave} encType="multipart/form-data"><label>Full name<input name="name" defaultValue={user.name} maxLength="80" required /></label><label>Username<input name="username" defaultValue={user.username} minLength="3" maxLength="40" pattern="[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*" required /><small className="muted">Letters, numbers, and single hyphens.</small></label><label>Email address<input value={user.email} readOnly aria-readonly="true" /><small className="muted">Email cannot be changed here.</small></label><div className="form-row"><label>Age<input name="age" type="number" min="1" max="120" defaultValue={user.age ?? ''} /></label><label>Phone<input name="phone" type="tel" maxLength="20" defaultValue={user.phone || ''} /></label></div><label>Profile picture<input name="profileImage" type="file" accept="image/jpeg,image/png,image/webp,image/gif" /></label><p className="muted">Account created {user.createdAt ? new Date(user.createdAt).toLocaleDateString('en-IN', { dateStyle: 'long' }) : 'date unavailable'}</p><div className="dialog-actions"><button type="button" className="text-btn" onClick={onClose}>Cancel</button><button className="primary-btn">Save profile</button></div></form></section></div>;
}

function TravelQuote() {
  const quotes = ['A new route can make an ordinary day memorable.', 'Collect small moments in places you have never been.', 'Take the scenic way when time allows.', 'Every journey begins with one thoughtful plan.', 'Leave room in the itinerary for a happy surprise.'];
  const [index, setIndex] = useState(() => Math.floor(Math.random() * quotes.length));
  const [minimized, setMinimized] = useState(false);
  useEffect(() => { if (minimized) return undefined; const timer = window.setInterval(() => setIndex(value => (value + 1) % quotes.length), 15000); return () => window.clearInterval(timer); }, [minimized, quotes.length]);
  if (minimized) return <button className="quote-reopen" type="button" onClick={() => setMinimized(false)} aria-label="Open travel inspiration">✈</button>;
  return <aside className="travel-quote" aria-label="Travel inspiration"><div className="travel-quote-head"><span aria-hidden="true">✈</span><strong>A little inspiration</strong><button type="button" onClick={() => setMinimized(true)} aria-label="Minimise travel inspiration">−</button></div><p key={index}>{quotes[index]}</p><button className="travel-quote-next" type="button" onClick={() => setIndex(value => (value + 1) % quotes.length)}>Another thought ↗</button></aside>;
}

function TripDetailsPage({ trips, onEdit, onDelete }) {
  const { tripId } = useParams();
  const trip = trips.find(item => item.id === tripId);
  if (!trip) return <section className="section-block"><Empty title="Trip not found">This trip may have been deleted, or it is not available in your account.</Empty><Link className="text-btn" to="/trips">Back to your trips</Link></section>;
  return <section className="section-block trip-detail-page"><Link className="text-btn" to="/trips">← All trips</Link><article className="trip-detail-card"><span className="trip-destination">{trip.destination}</span><h2>{trip.name}</h2><p className="muted">{dateLabel(trip.startDate)} – {dateLabel(trip.endDate)}</p><div className="trip-detail-facts"><p><span>Destination</span><strong>{trip.destination}</strong></p><p><span>Travellers</span><strong>{trip.travellers}</strong></p><p><span>Budget</span><strong>{currency(trip.budget)}</strong></p></div><div className="trip-card-actions">{(trip.isOwner || trip.accessRole === 'editor') && <button className="primary-btn" onClick={() => onEdit(trip)}>Edit trip</button>}{trip.isOwner && <button className="text-btn" onClick={() => onDelete(trip)}>Delete trip</button>}</div></article><TripWeatherMap trip={trip} /><ItineraryBuilder trip={trip} readOnly={!trip.isOwner && trip.accessRole !== 'editor'} />{trip.isOwner && <TripCollaborators trip={trip} />}</section>;
}

function TripWeatherMap({ trip }) {
  const [weather, setWeather] = useState(null); const [state, setState] = useState('loading'); const [error, setError] = useState('');
  useEffect(() => { let active = true; setState('loading'); apiRequest(`/api/v1/trips/${encodeURIComponent(trip.id)}/weather`).then(result => { if (active) { setWeather(result.data); setState('ready'); } }).catch(e => { if (active) { setError(e.message); setState('error'); } }); return () => { active = false; }; }, [trip.id]);
  const location = weather?.location;
  const mapUrl = location && `https://www.openstreetmap.org/export/embed.html?bbox=${location.longitude - 0.15}%2C${location.latitude - 0.1}%2C${location.longitude + 0.15}%2C${location.latitude + 0.1}&layer=mapnik&marker=${location.latitude}%2C${location.longitude}`;
  return <div className="trip-insights-grid"><section className="trip-insight-card"><h3>Destination map</h3>{state === 'loading' && <p className="muted">Finding this destination...</p>}{state === 'error' && <p className="form-error">{error}</p>}{state === 'ready' && !location && <p className="muted">{weather?.message || 'Location could not be found.'}</p>}{mapUrl && <><iframe title={`Map of ${location.label}`} src={mapUrl} loading="lazy" referrerPolicy="no-referrer"/><p className="muted">{location.label} · Map data © OpenStreetMap contributors</p></>}</section><section className="trip-insight-card"><h3>Weather at {trip.destination}</h3>{state === 'loading' && <p className="muted">Loading current weather and forecast...</p>}{state === 'error' && <p className="form-error">{error}</p>}{state === 'ready' && weather?.current && <><p className="trip-current-weather">{weather.current.temperature_2m}°C <small>{weatherCondition(weather.current.weather_code)} · Current temperature</small></p><p className="muted">Humidity {weather.current.relative_humidity_2m}% · Wind {weather.current.wind_speed_10m} km/h</p>{weather.forecastAvailable ? <ul className="trip-forecast">{weather.forecast.map(day => <li key={day.date}><span>{dateLabel(day.date)}</span><strong>{weatherCondition(day.code)} · {day.low}°–{day.high}°C</strong><small>{day.rainProbability == null ? 'Rain probability unavailable' : `Rain chance ${day.rainProbability}%`}</small></li>)}</ul> : <p className="muted">{weather.forecastUnavailable || 'Weather forecast is unavailable for those dates.'}</p>}<small>Weather data by Open-Meteo. Forecasts are limited to 16 days.</small></>}{state === 'ready' && !weather?.current && <p className="muted">Current conditions are not available for this destination.</p>}</section></div>;
}

function ItineraryBuilder({ trip, readOnly = false }) {
  const [days, setDays] = useState(trip.itinerary || []); const [state, setState] = useState('idle'); const [message, setMessage] = useState(''); const [saving, setSaving] = useState(false);
  useEffect(() => { setDays(trip.itinerary || []); setState('idle'); }, [trip.id, trip.itinerary]);
  async function generate() {
    setState('loading'); setMessage('');
    try {
      const result = await apiRequest(`/api/v1/trips/${encodeURIComponent(trip.id)}/places`);
      const found = result.data.places || [];
      if (!found.length) { setState('empty'); setMessage(result.data.message || 'No places were found near this destination.'); return; }
      const start = new Date(`${trip.startDate}T00:00:00`); const end = new Date(`${trip.endDate}T00:00:00`); const total = Math.max(1, Math.round((end - start) / 86400000) + 1);
      const generated = Array.from({ length: total }, (_, index) => { const date = new Date(start); date.setDate(date.getDate() + index); const selected = found.slice((index * 3) % found.length, (index * 3) % found.length + 3); return { date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`, activities: selected.map(place => ({ name: place.name, type: place.type, latitude: place.latitude, longitude: place.longitude })) }; });
      setDays(generated); setState('ready'); setMessage(`Built from ${found.length} nearby OpenStreetMap places. © OpenStreetMap contributors. Review and save your plan.`);
    } catch (e) { setState('error'); setMessage(e.message || 'Could not find places for this destination.'); }
  }
  async function save() {
    setSaving(true);
    try { await apiRequest(`/api/v1/trips/${encodeURIComponent(trip.id)}`, { method: 'PUT', body: JSON.stringify({ itinerary: days }) }); setMessage('Itinerary saved to this trip.'); }
    catch (e) { setMessage(e.message || 'Could not save this itinerary.'); }
    finally { setSaving(false); }
  }
  function addActivity(dayIndex) { const name = window.prompt('Name your activity'); if (!name?.trim()) return; setDays(current => current.map((day, index) => index === dayIndex ? { ...day, activities: [...day.activities, { name: name.trim().slice(0, 120), type: 'custom' }] } : day)); }
  const daysCount = Math.max(1, days.length || Math.round((new Date(`${trip.endDate}T00:00:00`) - new Date(`${trip.startDate}T00:00:00`)) / 86400000) + 1);
  const perDay = Number(trip.budget || 0) / daysCount; const perPerson = Number(trip.budget || 0) / Math.max(1, Number(trip.travellers || 1));
  return <section className="itinerary-panel"><div className="section-heading"><div><p className="eyebrow">TRIP PLANNING</p><h2>Day-by-day itinerary</h2><p className="muted">Recommendations use nearby places data. Check opening hours and access before you go.</p></div>{!readOnly && <button className="primary-btn" type="button" onClick={generate} disabled={state === 'loading'}>{state === 'loading' ? 'Finding places…' : days.length ? 'Regenerate suggestions' : 'Find places & plan days'}</button>}</div>{message && <p className={`muted ${state === 'error' ? 'form-error' : ''}`} role="status">{message}</p>}{days.length > 0 && <><div className="itinerary-days">{days.map((day, dayIndex) => <article className="itinerary-day" key={day.date}><h3>Day {dayIndex + 1} · {dateLabel(day.date)}</h3>{day.activities.map((activity, activityIndex) => <div className="itinerary-activity" key={`${activity.name}-${activityIndex}`}><span aria-hidden="true">✦</span><div><strong>{activity.name}</strong><small>{activity.type || 'Custom activity'}</small></div>{!readOnly && <button type="button" className="text-btn" aria-label={`Remove ${activity.name}`} onClick={() => setDays(current => current.map((item, index) => index === dayIndex ? { ...item, activities: item.activities.filter((_, i) => i !== activityIndex) } : item))}>Remove</button>}</div>)}{!readOnly && <button className="text-btn" type="button" onClick={() => addActivity(dayIndex)}>+ Add activity</button>}</article>)}</div><div className="itinerary-estimate"><strong>Planning estimate based on your trip budget</strong><span>{currency(perDay)} per day · {currency(perPerson)} per traveller for the trip</span><small>These are budget allocations, not live prices or guaranteed costs.</small></div>{!readOnly && <button className="primary-btn" type="button" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save itinerary'}</button>}</>}{state === 'empty' && <p className="muted">Try a broader destination name. No places were invented for this itinerary.</p>}
  </section>;
}

function TripCollaborators({ trip }) {
  const [connections, setConnections] = useState([]); const [collaborators, setCollaborators] = useState([]); const [userId, setUserId] = useState(''); const [role, setRole] = useState('viewer'); const [state, setState] = useState('loading'); const [error, setError] = useState('');
  const load = useCallback(async () => {
    setState('loading');
    try { const [people, team] = await Promise.all([apiRequest('/api/v1/users/connections'), apiRequest(`/api/v1/trips/${encodeURIComponent(trip.id)}/collaborators`)]); setConnections(people.data); setCollaborators(team.data); setState('ready'); }
    catch (e) { setError(e.message || 'Could not load collaborators.'); setState('error'); }
  }, [trip.id]);
  useEffect(() => { load(); }, [load]);
  async function add(event) { event.preventDefault(); setError(''); try { await apiRequest(`/api/v1/trips/${encodeURIComponent(trip.id)}/collaborators`, { method: 'POST', body: JSON.stringify({ userId, role }) }); setUserId(''); await load(); } catch (e) { setError(e.message || 'Could not add collaborator.'); } }
  async function remove(person) { try { await apiRequest(`/api/v1/trips/${encodeURIComponent(trip.id)}/collaborators/${encodeURIComponent(person.id)}`, { method: 'DELETE', body: '{}' }); await load(); } catch (e) { setError(e.message || 'Could not remove collaborator.'); } }
  const available = connections.filter(person => !collaborators.some(item => item.id === person.id));
  return <section className="collaborator-panel"><div className="section-heading"><div><p className="eyebrow">PLAN TOGETHER</p><h2>Trip collaborators</h2><p className="muted">Only accepted TripLite connections can be added.</p></div></div>{state === 'loading' && <p className="muted">Loading your connections…</p>}{state === 'error' && <p className="form-error" role="alert">{error}</p>}{state === 'ready' && <>{collaborators.length ? <ul className="collaborator-list">{collaborators.map(person => <li key={person.id}><span>{person.name} <small>@{person.username} · {person.role}</small></span><button type="button" className="text-btn" onClick={() => remove(person)}>Remove</button></li>)}</ul> : <p className="muted">No one else has access to this trip yet.</p>}<form className="collaborator-form" onSubmit={add}><label>Connection<select value={userId} onChange={event => setUserId(event.target.value)} required><option value="">Choose a connected traveller</option>{available.map(person => <option key={person.id} value={person.id}>{person.name} · @{person.username}</option>)}</select></label><label>Access<select value={role} onChange={event => setRole(event.target.value)}><option value="viewer">Viewer — can view the trip</option><option value="editor">Editor — can update trip details and itinerary</option></select></label><button className="primary-btn" disabled={!available.length}>Add collaborator</button></form>{!connections.length && <p className="muted">Connect with travellers in Discover People first.</p>}</>}{error && state === 'ready' && <p className="form-error" role="alert">{error}</p>}</section>;
}

function Dashboard({ trips, expenses, packingStats, create, viewTrips, onEdit, onDelete }) {
  const spots = [
    ['Agra', 'History & heritage', 'https://images.unsplash.com/photo-1524492412937-b28074a5d7da?auto=format&fit=crop&w=700&q=80', 'Heritage escape', '₹6,000–₹12,000'],
    ['Goa', 'Beaches & sunsets', 'https://images.unsplash.com/photo-1512343879784-a960bf40e7f2?auto=format&fit=crop&w=700&q=80', 'Coastal break', '₹8,000–₹18,000'],
    ['Jaipur', 'Culture & colour', 'https://images.unsplash.com/photo-1477587458883-47145ed94245?auto=format&fit=crop&w=700&q=80', 'Pink City tour', '₹6,500–₹13,000'],
  ];
  return <><section className="welcome-banner"><div><span className="banner-tag">YOUR TRAVEL COMPANION</span><h2>Where will you go next?</h2><p>Your trips, budget and packing essentials — all in one place.</p><button className="light-btn" onClick={create}>Plan a trip →</button></div><div className="banner-decoration" aria-hidden="true">✈</div></section>
    <section className="stats-grid"><Stat icon="✈" label="Total trips" value={trips.length} detail="Your adventures" /><Stat icon="₹" label="Total budget" value={currency(trips.reduce((s, t) => s + t.budget, 0))} detail="Across your trips" /><Stat icon="↗" label="Total spent" value={currency(expenses.reduce((s, e) => s + Number(e.amount), 0))} detail="Your recorded expenses" /><Stat icon="✓" label="Packing progress" value={`${packingStats.pct}%`} detail={`${packingStats.done} items packed`} /></section>
    <section className="section-block"><div className="section-heading"><div><h2>Popular destinations</h2><p className="muted">Get inspired for your next escape.</p></div></div><div className="destination-grid">{spots.map(([name, line, image, title, budget]) => <DestinationCard key={name} name={name} line={line} image={image} title={title} budget={budget} onPlan={() => create(name)} />)}</div></section>
    <section className="section-block"><div className="section-heading"><div><h2>My trips</h2><p className="muted">Your upcoming adventures in one view.</p></div><button className="text-btn" onClick={viewTrips}>View all →</button></div><div className="trips-grid">{trips.length ? trips.slice(0, 3).map(t => <TripCard key={t.id} trip={t} expenses={expenses} onEdit={onEdit} onDelete={onDelete} />) : <Empty title="Your story starts here">Create your first trip to see it here.</Empty>}</div></section></>;
}
function Stat({ icon, label, value, detail }) { return <article className="stat-card"><span className="stat-icon green">{icon}</span><p>{label}</p><h2>{value}</h2><small>{detail}</small></article>; }

function DestinationCard({ name, line, image, title, budget, onPlan }) {
  const [flipped, setFlipped] = useState(false);
  return <article className={`destination-card ${flipped ? 'is-flipped' : ''}`} onPointerEnter={e => { if (e.pointerType === 'mouse') setFlipped(true); }} onPointerLeave={e => { if (e.pointerType === 'mouse') setFlipped(false); }}>
    <div className="destination-card-inner"><div className="destination-face destination-front"><img src={image} alt={`${name} travel destination`} loading="lazy"/><div className="destination-overlay"><span>INDIA</span><h3>{name}</h3><p>{line}</p><button type="button" className="destination-flip" aria-pressed={flipped} onClick={() => setFlipped(true)}>Details <span aria-hidden="true">↻</span></button></div></div>
      <div className="destination-face destination-back"><div className="destination-back-heading"><div><span>{name.toUpperCase()} · INDIA</span><h3>{title}</h3></div><button type="button" className="destination-flip destination-flip-back" aria-pressed={flipped} onClick={() => setFlipped(false)}>Photo <span aria-hidden="true">↻</span></button></div><p className="destination-estimate">Illustrative estimate · per person<br/><strong>{budget}</strong> <span>3 days / 2 nights</span></p><p className="destination-costs">Includes local travel, accommodation, food and time to explore at your own pace.</p><p className="destination-tip"><strong>Good to know:</strong> Check seasonal weather, local transport, attraction hours, and ticket rules while planning.</p><div className="destination-back-actions"><span>Make it your own</span><button type="button" className="plan-trip-btn" onClick={onPlan}>Plan this trip</button></div></div>
    </div>
  </article>;
}

function Checklist({ trips, packingTrip, setPackingTrip, packing, setPacking, onAdd, onUpdate, onDelete, hasLegacy, importLegacy }) {
  const [editingId, setEditingId] = useState('');
  const [celebrationOpen, setCelebrationOpen] = useState(false);
  const activeTripRef = useRef(packingTrip);
  activeTripRef.current = packingTrip;
  const closeCelebration = useCallback(() => setCelebrationOpen(false), []);
  useEffect(() => { setCelebrationOpen(false); setEditingId(''); }, [packingTrip]);
  async function add(event) { event.preventDefault(); const form = event.currentTarget; const label = new FormData(form).get('item').trim(); if (!label) return; try { await onAdd({ name: label, packed: false }); form.reset(); } catch { /* API errors are reported by the parent request layer. */ } }
  async function toggleItem(item, checked) {
    const tripAtClick = packingTrip;
    const completesList = isFinalItemCompletion(packing, item.id, checked);
    try {
      await onUpdate(item.id, { packed: checked });
      if (completesList && tripAtClick && activeTripRef.current === tripAtClick) setCelebrationOpen(true);
    } catch { /* API errors are reported by the parent request layer. */ }
  }
  const packed = packing.filter(x => x.packed).length; const pct = packing.length ? Math.round(packed / packing.length * 100) : 0;
  function addStandard() {
    const categories = {
      'Identity and Documents': ['Aadhaar card or valid government ID', 'Driving licence (when needed)', 'Passport (for international travel)', 'Visa and entry permits (when required)', 'Tickets and booking confirmations', 'Travel insurance details', 'Emergency contact information'],
      'Money and Essentials': ['Wallet and cash', 'Debit/credit cards', 'UPI/payment access', 'Emergency cash'],
      Electronics: ['Phone and charger', 'Power bank', 'Earphones', 'Camera accessories (if needed)', 'Travel adapter (if needed)'],
      'Clothing and Personal Care': ['Clothes and extra outfit', 'Underwear and socks', 'Weather-appropriate clothing', 'Comfortable shoes', 'Toothbrush and toiletries', 'Sunscreen and sunglasses'],
      'Health and Safety': ['Personal medicines', 'Basic first-aid supplies', 'Prescriptions (when needed)', 'Hand sanitizer', 'Water bottle', 'Emergency contacts saved offline'],
      'Before Leaving Home': ['Check weather and transport status', 'Confirm accommodation and tickets', 'Charge devices', 'Download offline maps and tickets', 'Lock doors and windows', 'Switch off unnecessary appliances'],
    };
    const existing = new Set(packing.map(item => item.name.trim().toLocaleLowerCase()));
    const additions = Object.entries(categories).flatMap(([category, names]) => names.filter(name => !existing.has(name.toLocaleLowerCase())).map(name => ({ id: makeId(), name, category, packed: false })));
    additions.reduce((promise, item) => promise.then(() => onAdd(item)), Promise.resolve()).catch(() => {});
  }
  return <><section className="section-block"><div className="section-heading"><div><h2>Packing Checklist</h2><p className="muted">Everything you need for your next adventure.</p></div><span>{packed} of {packing.length} packed · {packing.length - packed} remaining</span></div>
    {hasLegacy && <div className="legacy-import-panel"><div><strong>Existing browser data found</strong><p className="muted">Review and copy unowned legacy expenses and packing items into this account.</p></div><button type="button" className="text-btn" onClick={importLegacy}>Review and import</button></div>}
    <label className="packing-trip-picker">Checklist for trip<select value={packingTrip} onChange={e => setPackingTrip(e.target.value)} required><option value="">Choose a trip</option>{trips.map(t => <option key={t.id} value={t.id}>{t.name} — {t.destination}</option>)}</select></label>
    {trips.length === 0 ? <Empty title="Create a trip first">Each packing list belongs to a trip you are planning.</Empty> : <><form className="packing-form" onSubmit={add}><input name="item" placeholder="e.g. Passport, charger, clothes" maxLength="100" autoComplete="off" required disabled={!packingTrip}/><button className="primary-btn" disabled={!packingTrip}>+ Add item</button></form><div className="packing-actions"><button type="button" className="primary-btn" onClick={addStandard} disabled={!packingTrip}>Use Standard Checklist</button><button type="button" className="text-btn" onClick={() => packing.filter(x => x.packed).forEach(x => onUpdate(x.id, { packed: false }).catch(() => {}))}>Reset completed items</button></div><div className="progress-track packing-progress-track" role="progressbar" aria-valuenow={pct} aria-valuemin="0" aria-valuemax="100"><span style={{ width: `${pct}%` }}/></div>{packing.length ? <ul className="packing-list">{packing.map(item => <li key={item.id}>{editingId === item.id ? <form className="packing-edit-form" onSubmit={e => { e.preventDefault(); const name = new FormData(e.currentTarget).get('name').trim(); if (name) onUpdate(item.id, { name }).catch(() => {}); setEditingId(''); }}><input name="name" defaultValue={item.name} maxLength="100" required/><button className="text-btn">Save</button><button type="button" className="text-btn" onClick={() => setEditingId('')}>Cancel</button></form> : <><label><input type="checkbox" checked={item.packed} onChange={e => toggleItem(item, e.target.checked)}/><span className={item.packed ? 'is-packed' : ''}>{item.name}</span></label><div><button type="button" className="text-btn" onClick={() => setEditingId(item.id)}>Edit</button><button type="button" className="text-btn" onClick={() => onDelete(item.id).catch(() => {})}>Delete</button></div></>}</li>)}</ul> : <p className="muted">Your checklist is empty. Add your first item!</p>}</>}
  </section>{celebrationOpen && <ReadyToGoCelebration onClose={closeCelebration} />}</>;
}

function ReadyToGoCelebration({ onClose }) {
  const closeButton = useRef(null);
  useEffect(() => {
    closeButton.current?.focus();
    const handleKeyDown = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);
  return <div className="ready-celebration-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="ready-confetti" aria-hidden="true">{Array.from({ length: 28 }, (_, index) => <i key={index} style={{ '--confetti-x': `${(index * 37) % 100}%`, '--confetti-delay': `${(index % 9) * 45}ms` }} />)}</div>
    <section className="ready-celebration" role="dialog" aria-modal="true" aria-labelledby="ready-title" aria-describedby="ready-message">
      <button ref={closeButton} className="ready-close" type="button" aria-label="Close celebration" onClick={onClose}>×</button>
      <div className="ready-art" aria-hidden="true"><span className="ready-spark ready-spark-left">✦</span><span className="ready-suitcase">🧳</span><span className="ready-plane">✈</span><span className="ready-spark ready-spark-right">✦</span></div>
      <p className="ready-kicker">THE JOURNEY IS CALLING</p>
      <h2 id="ready-title">YOU’RE READY TO GO!</h2>
      <p id="ready-message" className="ready-message">All packed. All set. Your adventure awaits!</p>
      <p className="ready-big-text">LET’SSSSS GOOOOO! <span aria-hidden="true">✈️</span></p>
      <button className="ready-go-button" type="button" onClick={onClose}>LET’S GO! <span aria-hidden="true">→</span></button>
    </section>
  </div>;
}

function Expenses({ trips, expenses, userId, loadState, reloadExpenses, onSave, onDelete, filter, setFilter }) {
  const [editing, setEditing] = useState(null);
  const [selectedTripId, setSelectedTripId] = useState('');
  const [alertTripId, setAlertTripId] = useState('');
  const alertedInMemory = useRef(new Set());
  const selectedTrip = trips.find(trip => trip.id === selectedTripId);
  const budgetStatus = useMemo(() => calculateTripBudget(selectedTrip, expenses), [selectedTrip, expenses]);
  const alertKey = selectedTrip ? `triplite-budget-alert:${encodeURIComponent(userId)}:${selectedTrip.id}` : '';
  const closeBudgetAlert = useCallback(() => setAlertTripId(''), []);

  useEffect(() => {
    if (trips.some(trip => trip.id === selectedTripId)) return;
    let rememberedTrip = '';
    try { rememberedTrip = localStorage.getItem(`triplite-budget-trip:${encodeURIComponent(userId)}`) || ''; } catch { /* Use the first trip when storage is unavailable. */ }
    setSelectedTripId(trips.some(trip => trip.id === rememberedTrip) ? rememberedTrip : (trips[0]?.id || ''));
  }, [trips, selectedTripId, userId]);

  useEffect(() => {
    if (loadState !== 'ready' || !selectedTrip || !alertKey) { setAlertTripId(''); return; }
    if (!budgetStatus.exceeded) {
      try { localStorage.removeItem(alertKey); } catch { /* Storage may be unavailable. */ }
      alertedInMemory.current.delete(alertKey);
      setAlertTripId('');
      return;
    }
    let alreadyAlerted = alertedInMemory.current.has(alertKey);
    try { alreadyAlerted = alreadyAlerted || localStorage.getItem(alertKey) === '1'; } catch { /* Keep the alert state for this visit. */ }
    if (shouldShowBudgetAlert({ exceeded: budgetStatus.exceeded, alreadyAlerted })) {
      try { localStorage.setItem(alertKey, '1'); } catch { /* In-memory state still prevents repeated renders. */ }
      alertedInMemory.current.add(alertKey);
      setAlertTripId(selectedTrip.id);
    }
  }, [loadState, selectedTrip, alertKey, budgetStatus]);

  const visible = expenses.filter(expense => filter === 'all' || !expense.tripId);
  const total = visible.reduce((sum, expense) => sum + Number(expense.amount), 0);
  async function save(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await onSave({ ...data, amount: Number(data.amount), id: editing?.id, tripId: data.tripId || '' });
      setEditing(null);
    } catch { /* API errors are reported by the parent request layer. */ }
  }

  return <><section className="section-block">
    <div className="section-heading">
      <div><h2>Travel Expenses</h2><p className="muted">Track your spending and stay within budget.</p></div>
      {trips.length > 0 && <label className="expense-budget-trip-picker"><span>Budget trip</span><select value={selectedTripId} onChange={event => {
        const tripId = event.target.value;
        setSelectedTripId(tripId);
        setAlertTripId('');
        try { localStorage.setItem(`triplite-budget-trip:${encodeURIComponent(userId)}`, tripId); } catch { /* Selection remains active for this visit. */ }
      }} aria-label="Select trip for budget alert">{trips.map(trip => <option key={trip.id} value={trip.id}>{trip.name} &mdash; {trip.destination}</option>)}</select></label>}
    </div>
    {loadState === 'loading' && <p className="expense-data-state" role="status">Loading your expenses...</p>}
    {loadState === 'error' && <p className="expense-data-error" role="alert">Could not load your latest expenses. <button type="button" className="text-btn" onClick={() => reloadExpenses().catch(() => {})}>Try again</button></p>}
    <section className="stats-grid"><Stat label="Filtered total" value={currency(total)} /><Stat label="Filtered transactions" value={visible.length} /></section>
    <p className="muted expense-global-summary">Expenses are saved to this browser profile and separated by account.</p>
    <form key={editing?.id || 'new-expense'} id="expense-form" className="expense-form" onSubmit={save}>
      <label>Expense description<input name="description" defaultValue={editing?.description || ''} placeholder="e.g. Hotel booking" maxLength="100" required /></label>
      <label>Amount (&#8377;)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={editing?.amount || ''} placeholder="e.g. 1500" required /></label>
      <label>Category<select name="category" defaultValue={editing?.category || 'Transport'}><option>Transport</option><option>Accommodation</option><option>Food</option><option>Activities</option><option>Shopping</option><option>Other</option></select></label>
      <label>Related trip<select name="tripId" defaultValue={editing?.tripId || ''}><option value="">Unassigned expense</option>{trips.map(trip => <option key={trip.id} value={trip.id}>{trip.name} &mdash; {trip.destination}</option>)}</select></label>
      <button className="primary-btn">{editing ? 'Save changes' : '+ Add expense'}</button>
      {editing && <button type="button" className="text-btn" onClick={() => setEditing(null)}>Cancel</button>}
    </form>
    <section className="section-block" id="expense-history">
      <div className="section-heading"><div><h2>Expense history</h2><p className="muted">Your recorded travel costs.</p></div><label className="expense-filter-label">Show<select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All expenses</option><option value="unassigned">Unassigned expenses</option></select></label></div>
      {visible.length ? <div className="expense-list">{visible.map(expense => <article className="expense-row" key={expense.id}><div><strong>{expense.description}</strong><p className="muted">{expense.category}{expense.tripId ? ` \u00b7 ${trips.find(trip => trip.id === expense.tripId)?.name || 'Trip'}` : ' \u00b7 Unassigned'}</p></div><strong>{currency(expense.amount)}</strong><button type="button" className="text-btn" onClick={() => setEditing(expense)}>Edit</button><button type="button" className="text-btn" onClick={() => onDelete(expense.id).catch(() => {})}>Delete</button></article>)}</div> : <p className="muted">No expenses recorded yet.</p>}
    </section>
  </section>{alertTripId === selectedTrip?.id && <BudgetExceededAlert trip={selectedTrip} budgetStatus={budgetStatus} onClose={closeBudgetAlert} />}</>;
}

function BudgetExceededAlert({ trip, budgetStatus, onClose }) {
  const closeButton = useRef(null);
  useEffect(() => {
    closeButton.current?.focus();
    const handleKeyDown = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return <div className="ready-celebration-backdrop budget-warning-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="ready-celebration budget-warning-modal" role="alertdialog" aria-modal="true" aria-labelledby="budget-alert-title" aria-describedby="budget-alert-message">
      <button ref={closeButton} className="ready-close" type="button" aria-label="Close budget alert" onClick={onClose}>&#215;</button>
      <div className="budget-warning-art" aria-hidden="true"><span>&#8377;</span><i>!</i></div>
      <p className="ready-kicker">TRIP BUDGET ALERT</p>
      <h2 id="budget-alert-title">OOPS! BUDGET EXCEEDED! &#128184;</h2>
      <p id="budget-alert-message" className="ready-message">Looks like you've crossed your planned trip budget!</p>
      <p className="budget-warning-extra">Those extra adventures are adding up! Time to watch your spending.</p>
      <p className="budget-warning-trip">{trip.name} &middot; {trip.destination}</p>
      <div className="budget-warning-details"><p><span>Planned budget</span><strong>{currency(budgetStatus.budget)}</strong></p><p><span>Total expenses</span><strong>{currency(budgetStatus.spent)}</strong></p><p><span>Amount exceeded</span><strong>{currency(budgetStatus.amountExceeded)}</strong></p></div>
      <button className="ready-go-button budget-warning-confirm" type="button" onClick={onClose}>OKAY, GOT IT!</button>
    </section>
  </div>;
}

function TripDialog({ trip, error, close, save }) {
  useEffect(() => { const key = e => e.key === 'Escape' && close(); window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [close]);
  return <div className="dialog-backdrop" role="presentation" onMouseDown={e => e.target === e.currentTarget && close()}><section className="trip-dialog" role="dialog" aria-modal="true" aria-labelledby="trip-dialog-title"><div className="dialog-heading"><h2 id="trip-dialog-title">{trip.id ? 'Edit your trip' : 'Create your trip'}</h2><button className="text-btn" onClick={close} aria-label="Close">×</button></div><form onSubmit={save}><label>Trip name<input name="name" defaultValue={trip.name || ''} maxLength="80" required/></label><label>Destination<input name="destination" defaultValue={trip.destination || ''} maxLength="100" required/></label><div className="form-row"><label>Start date<input name="startDate" type="date" min={trip.id ? trip.startDate : todayDateKey()} defaultValue={trip.startDate || ''} required/></label><label>End date<input name="endDate" type="date" min={trip.startDate || todayDateKey()} defaultValue={trip.endDate || ''} required/></label></div><div className="form-row"><label>Travellers<input name="travellers" type="number" min="1" max="50" defaultValue={trip.travellers || 1} required/></label><label>Budget (₹)<input name="budget" type="number" min="0" step="0.01" defaultValue={trip.budget ?? 10000} required/></label></div><p className="form-error" role="alert">{error}</p><div className="dialog-actions"><button type="button" className="text-btn" onClick={close}>Cancel</button><button className="primary-btn">{trip.id ? 'Save changes' : 'Save trip'}</button></div></form></section></div>;
}

export default App;

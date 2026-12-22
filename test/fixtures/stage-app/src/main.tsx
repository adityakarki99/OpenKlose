import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { send } from './mailer';

interface Event {
  id: string;
  name: string;
}

function Events() {
  const navigate = useNavigate();
  const [events, setEvents] = useState<Event[] | null>(null);
  useEffect(() => void fetch('/api/events').then((r) => r.json()).then(setEvents), []);
  return (
    <>
      <h1>Events</h1>
      <p>Signed in as {localStorage.getItem('user') || 'nobody'}</p>
      <p>Theme {/theme=(\w+)/.exec(document.cookie)?.[1] || 'none'}</p>
      {events && !events.length && <p>No events yet</p>}
      <ul>{events?.map((e) => <li key={e.id}>{e.name}</li>)}</ul>
      <button onClick={() => navigate('/new')}>New event</button>
      <button onClick={() => fetch('https://api.example.com/report', { method: 'POST' }).catch(() => {})}>Report</button>
      <a href="mailto:venue@example.com">Email venue</a>
    </>
  );
}

function NewEvent() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const create = async () => {
    const res = await fetch('/api/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    navigate(`/events/${(await res.json()).id}`);
  };
  return (
    <>
      <h1>New event</h1>
      <label>
        Name <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Door code <input type="password" />
      </label>
      <button onClick={create}>Create</button>
    </>
  );
}

function EventPage() {
  const { id } = useParams();
  const [event, setEvent] = useState<Event | null>(null);
  const [said, setSaid] = useState('');
  useEffect(() => void fetch(`/api/events/${id}`).then((r) => r.json()).then(setEvent), [id]);
  return (
    <>
      <h1>{event?.name || 'Loading'}</h1>
      <button onClick={() => send().then(setSaid)}>Send invites</button>
      <p>{said}</p>
      <a href="/">All events</a>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<Events />} />
      <Route path="/new" element={<NewEvent />} />
      <Route path="/events/:id" element={<EventPage />} />
    </Routes>
  </BrowserRouter>
);

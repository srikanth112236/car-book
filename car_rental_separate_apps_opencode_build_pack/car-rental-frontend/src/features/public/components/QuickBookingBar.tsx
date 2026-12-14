import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { PubIcon } from './primitives';

const CITIES = ['Hyderabad', 'Bengaluru', 'Mumbai', 'Another city'];

const TRIP_SERVICES: Record<string, string> = {
  'Self-drive': 'Self-Drive Rentals',
  'With chauffeur': 'Chauffeur & Executive',
  'Airport transfer': 'Airport Transfers',
  Subscription: 'Car Subscriptions',
};

function todayIso() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export function QuickBookingBar() {
  const navigate = useNavigate();
  const [city, setCity] = useState('Hyderabad');
  const [date, setDate] = useState('');
  const [trip, setTrip] = useState('Self-drive');
  const minDate = todayIso();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const params = new URLSearchParams();
    if (city && city !== 'Another city') params.set('pickup', city);
    if (date) params.set('date', date);
    params.set('service', TRIP_SERVICES[trip] ?? 'Self-Drive Rentals');
    if (trip === 'With chauffeur') params.set('mode', 'chauffeur');
    if (trip === 'Self-drive') params.set('mode', 'self-drive');
    navigate(`/contact?${params.toString()}`);
  };

  return (
    <form className="pub-quick-book" onSubmit={submit}>
      <div className="pub-quick-book-head">
        <span className="pub-icon-tile" style={{ width: 34, height: 34, borderRadius: 10 }}>
          <PubIcon name="clock" size={16} />
        </span>
        <div>
          <strong>Plan a trip in 20 seconds</strong>
          <span>Fixed quote. No deposit to enquire.</span>
        </div>
      </div>

      <label>
        <span>City</span>
        <select value={city} onChange={(event) => setCity(event.target.value)}>
          {CITIES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </label>

      <label>
        <span>Pickup date</span>
        <input
          type="date"
          min={minDate}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </label>

      <label>
        <span>I want</span>
        <select value={trip} onChange={(event) => setTrip(event.target.value)}>
          <option>Self-drive</option>
          <option>With chauffeur</option>
          <option>Airport transfer</option>
          <option>Subscription</option>
        </select>
      </label>

      <button type="submit" className="pub-btn pub-btn-primary pub-quick-book-btn">
        Check availability
        <PubIcon name="arrow" size={16} />
      </button>
    </form>
  );
}

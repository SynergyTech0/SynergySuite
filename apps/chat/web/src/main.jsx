import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { GUEST } from './api.js';
import { GuestDoor } from './guests.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(GUEST ? <GuestDoor><App /></GuestDoor> : <App />);

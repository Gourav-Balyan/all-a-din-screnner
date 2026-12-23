import React from 'react';
import ReactDOM from 'react-dom/client';
import { DirectionProvider } from '@/components/foundations/direction/direction';
import '@/styles/globals.css';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DirectionProvider locale="en">
      <App />
    </DirectionProvider>
  </React.StrictMode>,
);

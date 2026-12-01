import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { workerBackend } from './app/workerBackend';
import { MapView } from './map/MapView';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App createBackend={workerBackend} MapView={MapView} />
  </StrictMode>,
);

import './ui/styles.css';
import { App } from './ui/app';

const app = new App(document.getElementById('root')!);

// ?open=samples/HOUSE.DC opens a drawing at start-up (handy for demos and tests).
const params = new URLSearchParams(location.search);
for (const url of params.getAll('open')) void app.openUrl(url);

(window as unknown as { eDeltaCAD: App }).eDeltaCAD = app;

import { createApp } from 'vue';
import 'maplibre-gl/dist/maplibre-gl.css';
// the typeface the design names, shipped with the page: the same letters on every device (a browser fetches only the
// alphabets a page uses; Latin is 48 kB)
import '@fontsource-variable/inter';
import './styles.css';
import App from './App.vue';

createApp(App).mount('#app');

import { createApp } from 'vue';
import 'maplibre-gl/dist/maplibre-gl.css';
// the typeface the design names, shipped with the page: the same letters on every device (a browser fetches only the
// alphabets a page uses; Latin is 48 kB)
import '@fontsource-variable/inter';
import './styles.css';
import App from './App.vue';

// One address for search engines, whichever of the map's names served the page: the same path on maps.fundermaps.com
// (the query and the hash only move the camera). Set here and not in index.html: the inline script there is allowed by
// its hash in the content-security policy.
const canonical = document.createElement('link');
canonical.rel = 'canonical';
canonical.href = `https://maps.fundermaps.com${location.pathname}`;
document.head.append(canonical);

createApp(App).mount('#app');

import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ConverterApp from './ConverterApp.vue';

const app = createApp(ConverterApp);
app.use(createPinia());
app.mount('#app');

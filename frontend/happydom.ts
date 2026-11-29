import { GlobalRegistrator } from '@happy-dom/global-registrator';

// The page's tests render it in happy-dom, a browser DOM inside bun; replaceState needs a real address
GlobalRegistrator.register({ url: 'http://localhost/' });

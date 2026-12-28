import { transformWithEsbuild } from 'vite';
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [{
    name: 'next-page-jsx',
    enforce: 'pre',
    transform(source, id) {
      if (/src\/(?:app\/(?:collections\/\[slug\]\/(?:page|CategoryView)|products\/\[id\]\/page|account\/(?:page|HideOrderButton|OrderDetails)|admin\/customers\/page|thank-you\/page|failure\/page|policies\/\[slug\]\/page|guides\/(?:page|\[slug\]\/page))|components\/(?:SubscriberGamePopup|products\/ProductCard|guides\/(?:GuideCard|GuidesSection)|notifications\/(?:NotificationBell|NotificationItem|notificationIcons|IconHalo|IconBadge)|icons-extra))\.js$/.test(id)) {
        return transformWithEsbuild(source, id, { loader: 'jsx', jsx: 'automatic' });
      }
    },
  }],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'server-only': fileURLToPath(new URL('./tests/stubs/server-only.js', import.meta.url)),
    },
  },
});

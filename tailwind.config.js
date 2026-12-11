const screenHeight = 'var(--portal-viewport-height)';

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['selector', '[data-portal-theme="dark"]'],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      height: { screen: screenHeight, dvh: screenHeight },
      minHeight: { screen: screenHeight, dvh: screenHeight },
      maxHeight: { screen: screenHeight, dvh: screenHeight },
    },
  },
  plugins: [],
};

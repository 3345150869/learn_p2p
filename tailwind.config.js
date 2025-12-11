/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./views/**/*.ejs", // Adjust based on your template engine and file structure
    "./public/**/*.html",
    // Add other paths where you use Tailwind classes
  ],
  theme: {
    extend: {},
  },
  plugins: [],
};

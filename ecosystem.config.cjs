module.exports = {
  apps: [
    {
      name: 'mercu-bot',
      script: 'index.js',
      cwd: __dirname,
      autorestart: true,
      max_restarts: 50,
      restart_delay: 5000,
      time: true,
    },
  ],
}

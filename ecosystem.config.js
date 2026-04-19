// ecosystem.config.js — PM2 cluster config
// Spawns one process per CPU core automatically
module.exports = {
  apps: [
    {
      name: 'whatsapp-api',
      script: 'src/index.js',
      instances: 'max',          // use all CPU cores
      exec_mode: 'cluster',      // Node cluster mode
      watch: false,
      max_memory_restart: '1G',
      env_production: {
        NODE_ENV: 'production',
        PORT: 5000,
      },
      error_file: 'logs/err.log',
      out_file: 'logs/out.log',
      log_file: 'logs/combined.log',
      time: true,
      // Graceful shutdown
      kill_timeout: 10000,
      wait_ready: true,
      listen_timeout: 10000,
    },
    {
      name: 'whatsapp-worker',
      script: 'src/workers/messageWorker.js',
      instances: 2,
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '512M',
      env_production: {
        NODE_ENV: 'production',
      },
    },
    {
      name: 'whatsapp-notification-worker',
      script: 'src/workers/notificationWorker.js',
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '256M',
    },
  ],
};

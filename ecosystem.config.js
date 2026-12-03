module.exports = {
  apps : [{
    name: "𝐀𝐋𝐈-𝐌𝐃",
    script: "./index.js",
    watch: false,
    autorestart: true,
    max_memory_restart: process.env.PM2_MAX_MEMORY || '1500M',   // a restart in the middle of a big upload used to risk corrupting the login
    node_args: `--max-old-space-size=${process.env.NODE_HEAP_MB || 1280}`,
    kill_timeout: 8000,
    env: {
      NODE_ENV: "production",
    }
  }]
};

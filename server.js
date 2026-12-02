require('dotenv').config();
const path = require('path');
const express = require('express');
const apiApp = require('./api/index');

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(apiApp);
app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`WebGIS Risiko DBD Bandar Lampung aktif di http://localhost:${PORT}`);
  });
}

module.exports = app;

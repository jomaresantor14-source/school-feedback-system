const app = require('./app');
const db = require('./config/db');
const PORT = process.env.PORT || 3000;

db.checkConnection();

app.listen(PORT, () => console.log('http://localhost:' + PORT));
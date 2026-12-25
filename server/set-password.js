// Forgot the password? Run: docker compose exec perch node server/set-password.js "new password"
import { setPassword } from './auth.js';

try {
  await setPassword(process.argv[2]);
  console.log('Password changed. Sign in with the new one.');
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

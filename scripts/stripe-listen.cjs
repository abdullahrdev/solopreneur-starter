const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env');

function readEnv(name) {
  const text = fs.readFileSync(envPath, 'utf8');
  const match = text.match(new RegExp(`^${name}=(.*)$`, 'm'));
  return match?.[1]?.trim() ?? '';
}

function writeWebhookSecret(secret) {
  const text = fs.readFileSync(envPath, 'utf8');
  if (readEnv('STRIPE_WEBHOOK_SECRET') === secret) return false;
  const line = `STRIPE_WEBHOOK_SECRET=${secret}`;
  const next = /^STRIPE_WEBHOOK_SECRET=.*$/m.test(text)
    ? text.replace(/^STRIPE_WEBHOOK_SECRET=.*$/m, line)
    : `${text.trimEnd()}\n${line}\n`;
  fs.writeFileSync(envPath, next);
  return true;
}

function stripeCommand() {
  const brew = spawnSync('brew', ['--prefix', 'stripe'], { encoding: 'utf8' });
  if (brew.status === 0) {
    const bin = path.join(brew.stdout.trim(), 'bin', 'stripe');
    if (fs.existsSync(bin)) return bin;
  }
  return 'stripe';
}

const key = readEnv('STRIPE_SECRET_KEY');
if (!key || key.includes('placeholder')) {
  console.error(
    'STRIPE_SECRET_KEY is missing. Add a Stripe test key, then run pnpm stripe:listen.',
  );
  process.exit(1);
}

const child = spawn(
  stripeCommand(),
  [
    'listen',
    '--forward-to',
    'localhost:3001/billing/webhooks/stripe',
    '--events',
    'checkout.session.completed,checkout.session.expired',
    '--api-key',
    key,
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

function onData(chunk) {
  const plain = chunk.toString().replace(/\u001b\[[0-9;]*m/g, '');
  const secret = plain.match(/whsec_[^\s]+/)?.[0];
  if (secret && writeWebhookSecret(secret)) {
    console.log(
      'Updated STRIPE_WEBHOOK_SECRET from the Stripe CLI. Restart the API so signature checks use this listener.',
    );
  }
  process.stdout.write(plain.replace(/whsec_[^\s]+/g, 'whsec_[redacted]'));
}

child.stdout.on('data', onData);
child.stderr.on('data', onData);
child.on('exit', (code) => process.exit(code ?? 1));

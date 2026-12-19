// Builds the Lambda bundle and deploys infra/template.yaml with the AWS CLI.
// First deploy:  ADMIN_PASSWORD=<pin> npm run deploy
// Later deploys: npm run deploy   (keeps the existing password unless ADMIN_PASSWORD is set)
const { execFileSync, execSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const STACK = 'fll-scoreboard';
const REGION = 'us-east-1'; // CloudFront certificates must live in us-east-1

const aws = (...args) => execFileSync('aws', [...args, '--region', REGION], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const awsQuiet = (...args) => {
  try {
    return execFileSync('aws', [...args, '--region', REGION], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return null;
  }
};

function build() {
  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(BUILD);
  for (const item of ['src', 'public', 'logos', 'lambda.js', 'package.json', 'package-lock.json']) {
    fs.cpSync(path.join(ROOT, item), path.join(BUILD, item), { recursive: true });
  }
  execSync('npm ci --omit=dev --no-audit --no-fund', { cwd: BUILD, stdio: 'inherit' });
  // Prove the bundle has its dependencies before shipping it.
  execFileSync(process.execPath, ['-e', "require('serverless-http'); require('@aws-sdk/lib-dynamodb'); require('./src/app')"], { cwd: BUILD, stdio: 'inherit' });
}

function main() {
  const account = aws('sts', 'get-caller-identity', '--query', 'Account', '--output', 'text');
  const bucket = `fll-scoreboard-artifacts-${account}-${REGION}`;
  if (awsQuiet('s3api', 'head-bucket', '--bucket', bucket) === null) {
    console.log(`Creating artifact bucket ${bucket}`);
    aws('s3api', 'create-bucket', '--bucket', bucket);
    aws('s3api', 'put-public-access-block', '--bucket', bucket, '--public-access-block-configuration',
      'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true');
  }

  console.log('Building Lambda bundle...');
  build();

  const packaged = path.join(BUILD, '..', '.packaged-template.yaml');
  aws('cloudformation', 'package', '--template-file', path.join(ROOT, 'infra', 'template.yaml'),
    '--s3-bucket', bucket, '--s3-prefix', 'lambda', '--output-template-file', packaged);

  const status = awsQuiet('cloudformation', 'describe-stacks', '--stack-name', STACK,
    '--query', 'Stacks[0].StackStatus', '--output', 'text');
  if (status === 'ROLLBACK_COMPLETE') {
    throw new Error(`Stack ${STACK} failed its first create. Delete it (and the empty fll-scoreboard table it keeps) before deploying again.`);
  }
  const stackExists = status !== null;
  const overrides = [];
  if (process.env.ADMIN_PASSWORD) overrides.push(`AdminPassword=${process.env.ADMIN_PASSWORD}`);
  else if (!stackExists) throw new Error('First deploy needs ADMIN_PASSWORD set in the environment');
  if (!stackExists) overrides.push(`OriginSecret=${crypto.randomBytes(32).toString('hex')}`);

  console.log(`Deploying stack ${STACK} (a new CloudFront distribution takes several minutes)...`);
  execFileSync('aws', [
    'cloudformation', 'deploy', '--region', REGION,
    '--template-file', packaged,
    '--stack-name', STACK,
    '--capabilities', 'CAPABILITY_IAM',
    '--no-fail-on-empty-changeset',
    ...(overrides.length ? ['--parameter-overrides', ...overrides] : [])
  ], { stdio: 'inherit' });

  console.log(aws('cloudformation', 'describe-stacks', '--stack-name', STACK,
    '--query', 'Stacks[0].Outputs', '--output', 'table'));
}

main();

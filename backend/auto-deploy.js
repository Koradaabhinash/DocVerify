/**
 * Auto-deploy script - Deploys contract when Hardhat node is ready
 * Used by npm run dev to ensure contract is deployed before backend starts
 */

const { exec } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const RPC_URL = 'http://127.0.0.1:8545';
const MAX_RETRIES = 30;
const RETRY_DELAY = 1000;

async function checkNode() {
  return new Promise((resolve) => {
    const req = http.request(RPC_URL, { method: 'POST' }, (res) => {
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.write(JSON.stringify({ jsonrpc: '2.0', method: 'eth_blockNumber', params: [], id: 1 }));
    req.end();
  });
}

async function checkContractExists(address) {
  return new Promise((resolve) => {
    const req = http.request(RPC_URL, { method: 'POST' }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          // If code is '0x' or empty, contract doesn't exist at this address
          const code = result.result;
          resolve(code && code !== '0x' && code.length > 2);
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    req.write(JSON.stringify({ 
      jsonrpc: '2.0', 
      method: 'eth_getCode', 
      params: [address, 'latest'], 
      id: 1 
    }));
    req.end();
  });
}

async function waitForNode() {
  console.log('⏳ Waiting for Hardhat node...');
  for (let i = 0; i < MAX_RETRIES; i++) {
    if (await checkNode()) {
      console.log('✅ Hardhat node is ready!');
      return true;
    }
    await new Promise(r => setTimeout(r, RETRY_DELAY));
  }
  return false;
}

async function deploy() {
  return new Promise((resolve, reject) => {
    const deployProcess = exec(
      'npx hardhat run scripts/deploy.js --network localhost',
      { cwd: path.join(__dirname, '../blockchain') },
      (error, stdout, stderr) => {
        if (error) {
          console.error('❌ Deployment failed:', stderr);
          reject(error);
        } else {
          console.log(stdout);
          resolve();
        }
      }
    );
    deployProcess.stdout.pipe(process.stdout);
    deployProcess.stderr.pipe(process.stderr);
  });
}

async function main() {
  // Wait for node first
  if (!await waitForNode()) {
    console.error('❌ Hardhat node did not start in time');
    process.exit(1);
  }

  // Check if contract already deployed AND exists on-chain
  const contractPath = path.join(__dirname, 'contracts/DocVerify.json');
  if (fs.existsSync(contractPath)) {
    const contract = JSON.parse(fs.readFileSync(contractPath, 'utf8'));
    if (contract.address) {
      // Verify contract actually exists on the blockchain
      const exists = await checkContractExists(contract.address);
      if (exists) {
        console.log('✅ Contract verified at:', contract.address);
        process.exit(0);
      } else {
        console.log('⚠️  Contract not found on-chain, redeploying...');
      }
    }
  }

  // Deploy new contract
  try {
    await deploy();
    console.log('✅ Deployment complete!');
    process.exit(0);
  } catch (error) {
    process.exit(1);
  }
}

main();

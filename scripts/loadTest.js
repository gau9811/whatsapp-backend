// scripts/loadTest.js
// Run: node scripts/loadTest.js
// Tests API throughput before going to production

const autocannon = require('autocannon');

const BASE_URL = process.env.TEST_URL || 'http://localhost:5000';
const TEST_TOKEN = process.env.TEST_TOKEN || 'your-jwt-token-here';

const SCENARIOS = [
  {
    title: 'Health check (baseline)',
    url: `${BASE_URL}/api/health`,
    connections: 100,
    duration: 10,
    headers: {},
  },
  {
    title: 'List chats (authenticated, cached)',
    url: `${BASE_URL}/api/chats`,
    connections: 200,
    duration: 15,
    headers: { authorization: `Bearer ${TEST_TOKEN}` },
  },
  {
    title: 'User search',
    url: `${BASE_URL}/api/users/search?q=alice`,
    connections: 100,
    duration: 10,
    headers: { authorization: `Bearer ${TEST_TOKEN}` },
  },
];

const runScenario = (scenario) =>
  new Promise((resolve) => {
    console.log(`\n🔥 Running: ${scenario.title}`);
    console.log(`   URL: ${scenario.url}`);
    console.log(`   Connections: ${scenario.connections} | Duration: ${scenario.duration}s`);

    const instance = autocannon({
      url: scenario.url,
      connections: scenario.connections,
      duration: scenario.duration,
      headers: scenario.headers,
      pipelining: 1,
      timeout: 10,
    }, (err, result) => {
      if (err) {
        console.error(`   ❌ Error:`, err.message);
        return resolve(null);
      }

      const { requests, latency, errors, non2xx } = result;
      console.log(`\n   ✅ Results:`);
      console.log(`      Requests/sec:  ${Math.round(requests.average).toLocaleString()}`);
      console.log(`      Total requests: ${requests.total.toLocaleString()}`);
      console.log(`      Latency avg:   ${latency.average}ms`);
      console.log(`      Latency p99:   ${latency.p99}ms`);
      console.log(`      Latency p999:  ${latency.p999}ms`);
      console.log(`      Errors:        ${errors}`);
      console.log(`      Non-2xx:       ${non2xx}`);

      if (latency.p99 > 500) {
        console.log(`      ⚠️  p99 latency >500ms — investigate bottlenecks`);
      }
      if (errors > 0) {
        console.log(`      ⚠️  Errors detected — check server logs`);
      }

      resolve(result);
    });

    autocannon.track(instance, { renderProgressBar: true });
  });

const main = async () => {
  console.log('🚀 WhatsApp Backend Load Test');
  console.log(`   Target: ${BASE_URL}`);
  console.log('   Make sure the server is running before starting.\n');

  const results = [];
  for (const scenario of SCENARIOS) {
    const result = await runScenario(scenario);
    if (result) results.push({ scenario: scenario.title, ...result });
    // Cool down between scenarios
    await new Promise((r) => setTimeout(r, 2000));
  }

  console.log('\n📊 Summary:');
  console.log('─'.repeat(70));
  results.forEach((r) => {
    const status = r.latency?.p99 < 200 ? '✅' : r.latency?.p99 < 500 ? '⚠️' : '❌';
    console.log(`${status}  ${r.scenario.padEnd(45)} ${Math.round(r.requests?.average || 0).toLocaleString().padStart(8)} req/s  p99: ${r.latency?.p99}ms`);
  });
  console.log('─'.repeat(70));
  console.log('\nFor 10M DAU you need ~1,157 req/s sustained (10M × 10 req/day ÷ 86,400s)');
};

main().catch(console.error);

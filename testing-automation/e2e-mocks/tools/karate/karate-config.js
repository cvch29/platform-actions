function fn() {
  var baseUrl = karate.properties['baseUrl'];
  if (!baseUrl) {
    karate.fail('baseUrl es obligatorio');
  }
  karate.configure('connectTimeout', 3000);
  karate.configure('readTimeout', 10000);
  return {
    baseUrl: baseUrl,
    runId: java.util.UUID.randomUUID().toString().substring(0, 8).toUpperCase(),
  };
}

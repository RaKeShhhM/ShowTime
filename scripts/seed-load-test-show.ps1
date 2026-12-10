$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot

if ($env:NODE_ENV -eq 'production') {
  throw 'Refusing to seed a load-test show with NODE_ENV=production.'
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'Docker is not installed or not on PATH.'
}

$mongoScript = @'
const movieId = 'loadtest-local-movie';
db.movies.updateOne(
  { _id: movieId },
  { $setOnInsert: {
    title: 'Load Test Movie',
    overview: 'Disposable local movie for performance measurements.',
    poster_path: '/loadtest.jpg',
    backdrop_path: '/loadtest.jpg',
    release_date: '2026-01-01',
    original_language: 'en',
    genres: [],
    casts: [],
    vote_average: 0,
    runtime: 90
  } },
  { upsert: true }
);
const showDateTime = new Date(Date.now() + 24 * 60 * 60 * 1000);
const result = db.shows.insertOne({
  movie: movieId,
  showDateTime,
  showPriceCents: 100,
  occupiedSeats: {}
});
print(JSON.stringify({ showId: String(result.insertedId), movieId, showDateTime }));
'@

Push-Location $projectRoot
try {
  & docker compose -f docker-compose.yml -f docker-compose.loadtest.yml exec -T mongo mongosh quickshow --quiet --eval $mongoScript
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the load-test show.' }
} finally {
  Pop-Location
}

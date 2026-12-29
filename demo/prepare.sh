set -eu
mkdir -p .local/demo
cp demo/Dockerfile .local/demo/
test -d .local/demo/.git || git init -q -b main .local/demo
for version in 1 2 3 4 1; do
 sed "s/const version='Version 1'/const version='Version $version'/" demo/server.cjs > .local/demo/server.cjs
 git -C .local/demo add Dockerfile server.cjs
 git -C .local/demo diff --cached --quiet || git -C .local/demo -c user.name=DeployForge -c user.email=demo@example.invalid -c commit.gpgsign=false commit -qm "Demo release $version"
 git -C .local/demo rev-parse HEAD > ".local/version-$version.sha"
done
cp .local/version-1.sha .local/demo.sha

# Starts the app in a container. Hosting services hand over the data folder as the administrator (root).
# The app itself does not need those rights, so it gets the folder and runs as an ordinary user.
set -e
mkdir -p "$DATA_DIR"
app="node --disable-warning=ExperimentalWarning server/index.js"
if [ "$(id -u)" = 0 ]; then
  find "$DATA_DIR" ! -user node -exec chown node:node {} +
  exec setpriv --reuid=node --regid=node --init-groups $app
fi
exec $app

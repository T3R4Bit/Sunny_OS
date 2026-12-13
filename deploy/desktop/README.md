The release workflow puts the signed desktop installer and `latest.json` here before it builds
the core image. Core serves them to the desktop app, which offers them when it starts and from
Settings. The same two files are attached to a GitHub release for first installs.

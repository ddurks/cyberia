// Network client for the drawvidverse world server
// The connection itself (auth + join, pings, reconnects) is the shared
// DrawvidNet (drawvid-net.js, with wire.js; copied in by drawvidverse's
// tools/scripts/copy-wire.sh); this turns its messages into callbacks.

// Loaded as classic scripts (window.DrawvidWire, window.DrawvidNet): bundled,
// their module check finds the bundler's own `module` and breaks
import wireUrl from "./wire.js?url";
import netUrl from "./drawvid-net.js?url";

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

export class NetworkClient {
  constructor() {
    this.conn = null;
    this.playerId = null;
    this.worldId = null; // Store worldId for bootstrap upload
    this.connected = false; // Master connection flag
    this.bootstrap = null; // The world as last received, re-sent if a restarted server asks for one
    this.pendingBootstrap = null; // An upload asked for before the welcome, sent after it

    // Player customization
    this.playerName = "Player";
    this.coatColor = { r: 255, g: 255, b: 255 };

    // Snapshots carry only what changed since the last one: the players in
    // view, the mobs and our own position as they now stand, by index
    this.players = new Map();
    this.mobs = new Map();
    this.you = null;

    // Callbacks
    this.onConnected = null;
    this.onConnection = null; // Connection status: reconnecting, offline, full...
    this.onFull = null; // (kind, msg): "game" or "drawvidverse"
    this.onSnapshot = null;
    this.onBootstrapRequired = null;
    this.onBootstrapData = null;
    this.onChat = null; // Callback for chat messages
    this.onBulletSpawn = null; // Callback for bullet spawn
    this.onBulletHit = null; // Callback for bullet hit
    this.onGunSpawn = null; // Callback for gun spawn
    this.onGunDisappear = null; // Callback for gun disappear
    this.onVideoSync = null; // Callback for synced video timestamp
    this.onError = null;
    this.onStatus = null; // Status updates for loading screen

    this.inputSeq = 0;
    this.lastSentInput = null;
    this.inputHistory = []; // Store last 120 inputs (2 seconds at 60fps)
    this.maxInputHistory = 120;
  }

  // Last measured round trip, ms
  get rtt() {
    return this.conn ? this.conn.rtt : undefined;
  }

  // Connect to the world server. Resolves on the first welcome; rejects if
  // that first try fails (it keeps trying meanwhile, and onConnected says
  // when it gets in)
  async connectDirectly(
    worldServerUrl,
    token,
    coatColor,
    worldId = "test-world",
  ) {
    this.worldId = worldId;
    if (coatColor) {
      this.coatColor = coatColor;
    }
    if (this.onStatus)
      this.onStatus("Your Patience Serves The Collective, Comrade...");

    if (!window.DrawvidNet) {
      await loadScript(wireUrl);
      await loadScript(netUrl);
    }

    return new Promise((resolve, reject) => {
      this.conn = window.DrawvidNet.connect({
        url: worldServerUrl,
        token,
        name: this.playerName,
        join: () => ({ coatColor: this.coatColor }),
        v: 1,
        onWelcome: (welcome) => {
          this.connected = true;
          this.playerId = welcome.playerId;
          this.players.clear();
          this.mobs.clear();
          this.you = null;
          if (this.onConnected) {
            this.onConnected(this.playerId);
          }
          if (this.pendingBootstrap) {
            this.send(this.pendingBootstrap);
            this.pendingBootstrap = null;
          }
          resolve();
        },
        onMessage: (msg) => this._handleWorldMessage(msg),
        onStatus: (status, code) => {
          if (status !== "online") this.connected = false;
          if (status !== "online" && status !== "connecting") {
            console.log(`World server connection: ${status} (code ${code})`);
            reject(new Error(`World server ${status}`));
          }
          if (this.onConnection) this.onConnection(status);
        },
        onFull: (kind, msg) => {
          if (this.onFull) this.onFull(kind, msg);
        },
        onOutdated: () => window.location.reload(),
      });
    });
  }

  // Send any message to the world server
  send(msg) {
    return this.conn ? this.conn.send(msg) : false;
  }

  // Send input to world server
  sendInput(mx, mz, yaw, jump) {
    if (!this.connected) {
      return;
    }

    this.inputSeq++;

    // Store input for reconciliation
    this.inputHistory.push({
      seq: this.inputSeq,
      mx,
      mz,
      yaw,
      jump,
      timestamp: Date.now(),
    });

    // Keep only recent inputs
    if (this.inputHistory.length > this.maxInputHistory) {
      this.inputHistory.shift();
    }

    this.send({
      t: "in",
      seq: this.inputSeq,
      mx,
      mz,
      yaw,
      jump,
    });
  }

  // Fire bullet from player
  fireBullet(posX, posY, posZ, velX, velY, velZ) {
    this.send({
      t: "fb", // Fire bullet
      x: posX,
      y: posY,
      z: posZ,
      vx: velX,
      vy: velY,
      vz: velZ,
    });
  }

  // Spawn gun for player
  spawnGun() {
    this.send({
      t: "gs", // Gun spawn
    });
  }

  // Send dance animation
  sendDance() {
    this.send({
      t: "d", // Dance
    });
  }

  // Upload world bootstrap (terrain + trees)
  uploadBootstrap(payload) {
    const msg = {
      t: "bootstrapUpload",
      worldId: this.worldId,
      version: 1,
      payload,
    };
    // The server asks before its welcome: held till then
    if (!this.send(msg)) this.pendingBootstrap = msg;
  }

  disconnect() {
    if (this.conn) {
      this.conn.close();
    }
  }

  // Private methods

  // Apply a snapshot's changes to what we have, and give back the whole:
  // { you, p: players in view, m: mobs }
  _applySnapshot(msg) {
    for (const i of msg.g || []) this.players.delete(i);
    for (const [i, id, name, c] of msg.n || []) {
      const coatColor = c && { r: c[0], g: c[1], b: c[2] };
      this.players.set(i, { id, name, coatColor });
    }
    for (const [i, x, y, z, grounded] of msg.p || []) {
      Object.assign(this.players.get(i), { x, y, z, grounded });
    }
    for (const [i, id, isAlive, health, animation] of msg.mn || []) {
      this.mobs.set(i, { ...this.mobs.get(i), id, isAlive, health, animation });
    }
    for (const [i, x, y, z, isMoving] of msg.m || []) {
      Object.assign(this.mobs.get(i), { x, y, z, isMoving });
    }
    if (msg.you) this.you = { x: msg.you[0], y: msg.you[1], z: msg.you[2] };
    return {
      you: this.you,
      p: Array.from(this.players.values()),
      m: Array.from(this.mobs.values()),
    };
  }

  _handleWorldMessage(msg) {
    switch (msg.t) {
      case "ack":
        // Acknowledge message received
        console.log("[Network] Acknowledged:", msg.originalType);
        break;

      case "bootstrapRequired":
        // Bootstrap required (first player)
        if (this.onBootstrapRequired) {
          this.onBootstrapRequired();
        }
        break;

      case "bootstrapData":
        // Bootstrap data received
        this.bootstrap = msg.payload;
        if (this.onBootstrapData) {
          this.onBootstrapData(msg.payload);
        }
        break;

      case "s": {
        // Snapshot: changes, applied to what we have
        const snapshot = this._applySnapshot(msg);
        if (this.onSnapshot) {
          this.onSnapshot(snapshot);
        }
        break;
      }

      case "err":
        console.error("World server error:", msg.msg);
        if (this.onError) {
          this.onError("world", msg.msg);
        }
        break;

      case "pong":
        // Ping response
        break;

      case "videoSync":
        // Synced video timestamp from server
        if (this.onVideoSync) {
          this.onVideoSync(msg.timestamp);
        }
        break;

      case "chat":
        // Chat message from another player
        if (this.onChat) {
          this.onChat({
            playerId: msg.playerId,
            playerName: msg.playerName,
            text: msg.text,
            timestamp: msg.timestamp,
          });
        }
        break;

      case "b":
        // Bullet spawn
        if (this.onBulletSpawn) {
          this.onBulletSpawn({
            id: msg.id,
            x: msg.x,
            y: msg.y,
            z: msg.z,
            vx: msg.vx,
            vy: msg.vy,
            vz: msg.vz,
            playerId: msg.playerId,
          });
        }
        break;

      case "bh":
        // Bullet hit
        if (this.onBulletHit) {
          this.onBulletHit({
            bulletId: msg.bulletId,
            targetPlayerId: msg.targetPlayerId,
            shooterId: msg.shooterId,
          });
        }
        break;

      case "gs":
        // Gun spawn
        if (this.onGunSpawn) {
          this.onGunSpawn({
            playerId: msg.playerId,
          });
        }
        break;

      case "gd":
        // Gun disappear
        if (this.onGunDisappear) {
          this.onGunDisappear({
            playerId: msg.playerId,
          });
        }
        break;

      case "d":
        // Dance
        if (this.onDance) {
          this.onDance(msg.playerId);
        }
        break;

      default:
        console.log("← Unknown message:", msg.t);
    }
  }
}

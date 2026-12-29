import { request } from "node:http";
import { homedir } from "node:os";
export function read<T>(id: string, path: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw Error("Invalid container");
  return dockerGet<T>("/containers/" + id + "/" + path);
}
export function dockerGet<T>(endpoint: string) {
  return new Promise<T>((resolve, reject) => {
    const req = request(
      {
        socketPath: homedir() + "/.colima/deployforge/docker.sock",
        path: endpoint,
        signal: AbortSignal.timeout(2000),
      },
      (res) => {
        let data = "";
        res.on("data", (part) => {
          data += part;
          if (data.length > 2000000) res.destroy();
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            if (res.statusCode !== 200) throw Error();
            resolve(JSON.parse(data));
          } catch {
            reject(Error("Docker statistics unavailable"));
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

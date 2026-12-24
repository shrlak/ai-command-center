import { n } from './numbers.mjs';
const row = (name, mtu, net, addr, ip, ie, ib, op, oe, ob, c) => console.log(`${name.padEnd(10)} ${String(mtu).padEnd(5)} ${net.padEnd(11)} ${addr.padEnd(17)} ${String(ip).padStart(8)} ${String(ie).padStart(5)} ${String(ib).padStart(10)} ${String(op).padStart(8)} ${String(oe).padStart(5)} ${String(ob).padStart(10)} ${String(c).padStart(5)}`);
row('Name', 'Mtu', 'Network', 'Address', 'Ipkts', 'Ierrs', 'Ibytes', 'Opkts', 'Oerrs', 'Obytes', 'Coll');
row('lo0', 16384, '<Link#1>', '', 918273, 0, 512345678, 918273, 0, 512345678, 0);
row('en0', 1500, '<Link#15>', 'a4:83:e7:00:00:01', Math.round(n.down / 1200), 0, n.down, Math.round(n.up / 400), 0, n.up, 0);
row('en0', 1500, '192.168.1', '192.168.1.20', Math.round(n.down / 1200), '-', n.down, Math.round(n.up / 400), '-', n.up, '-');
row('en1', 1500, '<Link#9>', '82:0e:00:00:00:02', 0, 0, 0, 0, 0, 0, 0);
row('awdl0', 1500, '<Link#17>', '6e:11:00:00:00:03', 1204, 0, 312345, 9811, 0, 2212345, 0);
row('utun4', 1380, '<Link#22>', '', Math.round(n.down / 1200), 0, n.down, Math.round(n.up / 400), 0, n.up, 0);

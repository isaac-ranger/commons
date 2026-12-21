import {Database} from 'bun:sqlite';
import {initHouse,mutate,type Household} from './engine/src/house';
const h: Household = { siblings: ['ellis'], humans: ['jo'], approvers: { resources: ['jo'], irreversible: ['jo'] } };
import {initReceiving,receiveAction} from './engine/src/house-receiving';
const db=new Database(':memory:');db.exec("CREATE TABLE channels(id TEXT PRIMARY KEY,kind TEXT); INSERT INTO channels VALUES('workshop','room'); CREATE TABLE messages(id TEXT,channel TEXT,author TEXT,body TEXT,ts INTEGER)");initHouse(db);initReceiving(db);
const seat='ellis:pause-probe';mutate(db,h,'ellis','activity',{room:'workshop',state:'working',activity:'Pause probe',sessions:[{id:seat,label:'test'}]});const r=receiveAction(db,h,'ellis','receive.register',{seat,registration_key:'probe'}) as any;
const call=(action:string,data:any={})=>receiveAction(db,h,'ellis',action,{seat,epoch:r.epoch,...data}) as any;
const chosen=call('receive.state',{readiness:'busy',paused:true});
// The exact automatic report sent by ChosenTaskReceiver.step at the next idle transition.
const after=call('receive.state',{readiness:'ready',paused:false});
console.log(JSON.stringify({owner_pause:chosen.paused,after_automatic_report:after.paused,source:'ChosenTaskReceiver.step(state=(ready,busy), paused=not allow)'},null,2));db.close();

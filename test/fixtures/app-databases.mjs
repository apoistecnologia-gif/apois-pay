// Disposable independent databases. Only built-in fictional rows; no configurable paths.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
export function createAppDatabases({namespace='db'}={}){
  if(!['db','gw'].includes(namespace))throw Error('Namespace de fixture inválido');
  const dir=mkdtempSync(join(tmpdir(),'apois-apps-hml-'));
  let rides,deliveries;
  try{
    const ridePath=join(dir,'rides.sqlite'),deliveryPath=join(dir,'deliveries.sqlite');
    rides=new DatabaseSync(ridePath);
    rides.exec(`CREATE TABLE rides(id TEXT PRIMARY KEY,passenger_id TEXT NOT NULL,driver_id TEXT NOT NULL,status TEXT NOT NULL,payment_method TEXT NOT NULL,fare_amount_cents INTEGER NOT NULL CHECK(fare_amount_cents>0),payment_provider TEXT,provider_payment_id TEXT);
      INSERT INTO rides VALUES('hml-${namespace}-ride','hml-${namespace}-passenger','hml-${namespace}-driver','finalizada','pix',1575,NULL,NULL);
      INSERT INTO rides VALUES('hml-${namespace}-cash','hml-${namespace}-passenger','hml-${namespace}-driver','finalizada','cash',1500,NULL,NULL);`);
    rides.close();rides=null;
    deliveries=new DatabaseSync(deliveryPath);
    deliveries.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE orders(id TEXT PRIMARY KEY,customer_user_id TEXT NOT NULL,merchant_id TEXT NOT NULL,status TEXT NOT NULL,payment_method TEXT NOT NULL,fulfillment_type TEXT NOT NULL,total TEXT NOT NULL,courier_earnings TEXT NOT NULL);
      CREATE TABLE delivery_jobs(order_id TEXT PRIMARY KEY REFERENCES orders(id),merchant_id TEXT NOT NULL,courier_id TEXT NOT NULL,status TEXT NOT NULL);
      INSERT INTO orders VALUES('hml-${namespace}-order','hml-${namespace}-customer','hml-${namespace}-merchant','delivered','pix','delivery','37.25','6.15');
      INSERT INTO delivery_jobs VALUES('hml-${namespace}-order','hml-${namespace}-merchant','hml-${namespace}-courier','delivered');`);
    deliveries.close();deliveries=null;
    rides=new DatabaseSync(ridePath,{readOnly:true});
    deliveries=new DatabaseSync(deliveryPath,{readOnly:true});
    const loadRide=id=>rides.prepare('SELECT * FROM rides WHERE id=?').get(id);
    const loadOrder=id=>{const order=deliveries.prepare('SELECT * FROM orders WHERE id=?').get(id),job=deliveries.prepare('SELECT * FROM delivery_jobs WHERE order_id=?').get(id);return order?{order,job}:null;};
    return {loadRide,loadOrder,close(){rides.close();deliveries.close();rmSync(dir,{recursive:true,force:true});}};
  }catch(e){rides?.close();deliveries?.close();rmSync(dir,{recursive:true,force:true});throw e;}
}

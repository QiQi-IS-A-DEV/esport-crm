'use strict';

// Run explicitly against the demo workspace. Never part of Portal startup.
const { pool, getWorkspaceMeta } = require('./pool');
const { randomUUID } = require('node:crypto');
const workspace = '595ddc77-5e12-4da6-ac13-56d7bd35d009';
const dashboard = 'c1a43265-16b9-4dc1-81f3-a3bda81291e9';
const legacyViews=['Tổng quan CLB','Doanh nghiệp đối tác','Đại diện đối tác','Cơ hội tài trợ','Đội tuyển','Tuyển thủ','Công việc','Ghi chú'];
const objects = {
  dashboard: ['Dashboard', 'Báo cáo tài trợ và đội hình', { title:'Tên báo cáo' },'Dashboards'],
  company: ['Company', 'Doanh nghiệp có thể có nhiều đại diện và nhiều cơ hội. Phụ trách CLB là người quản lý quan hệ với doanh nghiệp.', {
    name:'Doanh nghiệp', partnerType:'Loại đối tác', people:'Đại diện đối tác', accountOwner:'Phụ trách CLB', opportunities:'Cơ hội tài trợ', domainName:'Website', address:'Địa chỉ', annualRevenue:'Doanh thu doanh nghiệp / năm'
  },'Companies'],
  person: ['Person', 'Người liên hệ bên ngoài CLB. Mỗi đại diện thuộc một doanh nghiệp và có thể tham gia nhiều cơ hội.', {
    name:'Họ tên đại diện', company:'Doanh nghiệp', jobTitle:'Chức vụ', pointOfContactForOpportunities:'Cơ hội liên quan', emails:'Email', phones:'Điện thoại'
  },'People'],
  opportunity: ['Opportunity', 'Một đề xuất của doanh nghiệp cho một đội hoặc cả CLB. Khi ký kết, cập nhật thời hạn và quyền lợi trên chính cơ hội này.', {
    name:'Cơ hội tài trợ', company:'Doanh nghiệp', pointOfContact:'Đại diện đối tác', owner:'Phụ trách cơ hội (CLB)', team:'Đội thụ hưởng', stage:'Giai đoạn', amount:'Giá trị tài trợ', closeDate:'Ngày chốt', contractStartDate:'Ngày bắt đầu', contractEndDate:'Ngày kết thúc', contractDuration:'Thời hạn', committedBenefits:'Quyền lợi cam kết'
  },'Opportunities'],
  team: ['Team', 'Đội thi đấu theo bộ môn. Xem danh sách tuyển thủ và các cơ hội tài trợ dành cho đội.', {
    name:'Tên đội', gameTitle:'Bộ môn', players:'Tuyển thủ', opportunities:'Cơ hội tài trợ', teamStatus:'Trạng thái đội', teamManager:'Quản lý đội', contactEmail:'Email đội', contactPhone:'Điện thoại đội'
  },'Teams'],
  player: ['Player', 'Hồ sơ tuyển thủ, đội hiện tại và thời hạn hợp đồng thi đấu.', {
    name:'Họ tên', nickname:'Tên thi đấu', team:'Đội tuyển', inGameRole:'Vị trí thi đấu', contractStatus:'Hợp đồng thi đấu', contractStartDate:'Ngày bắt đầu', contractEndDate:'Ngày kết thúc', email:'Email', phone:'Điện thoại', dateOfBirth:'Ngày sinh'
  },'Players'],
  task: ['Task', 'Việc cần làm, người nhận việc và các hồ sơ liên quan.', { title:'Công việc', taskTargets:'Hồ sơ liên quan', assignee:'Người thực hiện', status:'Trạng thái', dueAt:'Hạn hoàn thành', bodyV2:'Nội dung' },'Tasks'],
  note: ['Note', 'Thông tin trao đổi gắn với một hoặc nhiều hồ sơ.', { title:'Tiêu đề', noteTargets:'Hồ sơ liên quan', bodyV2:'Nội dung' },'Notes']
};
const tables = {
  company:'name partnerType people accountOwner opportunities domainName',
  person:'name company jobTitle pointOfContactForOpportunities emails phones',
  opportunity:'name company pointOfContact owner team stage amount closeDate contractStartDate contractEndDate committedBenefits',
  team:'name gameTitle players opportunities teamManager teamStatus contactEmail',
  player:'name nickname team inGameRole contractStatus contractStartDate contractEndDate email'
};
const optionNames = {
  teamStatus:{ACTIVE:'Đang hoạt động', RECRUITING:'Đang tuyển', INACTIVE:'Ngừng hoạt động'},
  contractStatus:{ACTIVE:'Còn hiệu lực', EXPIRED:'Hết hạn', TERMINATED:'Đã chấm dứt'},
  gameTitle:{LIEN_MINH:'Liên Minh'},
  partnerType:{NHA_TAI_TRO_CHINH:'Nhà tài trợ chính',DOI_TAC_TRUYEN_THONG:'Đối tác truyền thông',DON_VI_TO_CHUC:'Đơn vị tổ chức'},
  stage:{NEW:'Tiếp cận',SCREENING:'Gửi đề xuất',MEETING:'Đàm phán',PROPOSAL:'Ký kết',CUSTOMER:'Từ chối'}
};
async function run() {
  const ws = await getWorkspaceMeta();
  if (ws.id !== workspace || ws.databaseSchema !== 'workspace_5agrwstdpuqi9zvpqnf34asqx') throw Error('Sai workspace demo');
  const db = await pool.connect();
  const q = async (sql,args=[]) => (await db.query(sql,args)).rows;
  const schema = '"' + ws.databaseSchema + '"';
  try {
    await q('BEGIN');
    await q("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'");
    const [{app}] = await q('SELECT "workspaceCustomApplicationId" app FROM core.workspace WHERE id=$1 FOR UPDATE',[workspace]);
    if (!app) throw Error('Missing Custom app');
    const objectRows = await q('SELECT * FROM core."objectMetadata" WHERE "workspaceId"=$1 AND "nameSingular"=ANY($2) AND "isActive"',[workspace,Object.keys(objects)]);
    const ids = Object.fromEntries(objectRows.map(o=>[o.nameSingular,o.id]));
    if (objectRows.length !== Object.keys(objects).length) throw Error('Thiếu đối tượng');
    const prior = await q(`SELECT name,settings,"relationTargetObjectMetadataId" target FROM core."fieldMetadata" WHERE
       ("objectMetadataId"=$1 AND name='team') OR ("objectMetadataId"=$2 AND name='opportunities')`,[ids.opportunity,ids.team]);
    if (prior.length && !(prior.length===2 && prior.some(f=>f.target===ids.team && f.settings.joinColumnName==='teamId') && prior.some(f=>f.target===ids.opportunity))) throw Error('Quan hệ đội đã tồn tại với cấu hình khác');
    if (!prior.length) {
      await q(`ALTER TABLE ${schema}.opportunity ADD COLUMN "teamId" uuid REFERENCES ${schema}._team(id) ON DELETE SET NULL;
        CREATE INDEX "IDX_esports_opportunity_team" ON ${schema}.opportunity ("teamId");
        UPDATE ${schema}.opportunity o SET "teamId"=r.team_id FROM public.portal_opportunity_reviews r WHERE o.id=r.opportunity_id AND r.team_id IS NOT NULL`);
      const a=randomUUID(),b=randomUUID();
      await q(`INSERT INTO core."fieldMetadata"
        (id,"objectMetadataId",name,label,type,description,icon,settings,"isActive","relationTargetFieldMetadataId","relationTargetObjectMetadataId","workspaceId","applicationId","universalIdentifier")
        VALUES ($1,$3,'team','Team','RELATION','Để trống nếu tài trợ chung cho CLB.','IconUsers',
          '{"relationType":"MANY_TO_ONE","onDelete":"SET_NULL","joinColumnName":"teamId"}',true,$2,$4,$5,$6,gen_random_uuid()),
          ($2,$4,'opportunities','Opportunities','RELATION','Các cơ hội tài trợ dành riêng cho đội này.','IconTargetArrow',
          '{"relationType":"ONE_TO_MANY"}',true,$1,$3,$5,$6,gen_random_uuid())`,[a,b,ids.opportunity,ids.team,workspace,app]);
      await q(`WITH idx AS (INSERT INTO core."indexMetadata" (name,"workspaceId","objectMetadataId","isUnique","indexType","universalIdentifier","applicationId","isSystemSideEffect")
        VALUES ('IDX_esports_opportunity_team',$1,$2,false,'BTREE',gen_random_uuid(),$3,true) RETURNING id)
        INSERT INTO core."indexFieldMetadata" ("indexMetadataId","fieldMetadataId","order","workspaceId") SELECT id,$4,0,$1 FROM idx`,[workspace,ids.opportunity,app,a]);
    }

    // Cross-client writes. Portal locks the opportunity before writing its review.
    // DISTINCT checks stop recursion. Retain existing evaluations on initial import.
    await q(`
      CREATE OR REPLACE FUNCTION ${schema}.esports_opportunity_review() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF pg_trigger_depth()>1 THEN RETURN NEW; END IF;
        IF TG_OP='INSERT' AND NEW."teamId" IS NULL THEN RETURN NEW; END IF;
        IF TG_OP='UPDATE' AND (NEW."teamId",NEW."ownerId",NEW.stage,NEW.name,NEW."companyId",NEW."pointOfContactId",NEW."amountAmountMicros",NEW."amountCurrencyCode",NEW."closeDate",NEW."contractStartDate",NEW."contractEndDate",NEW."committedBenefits")
          IS NOT DISTINCT FROM (OLD."teamId",OLD."ownerId",OLD.stage,OLD.name,OLD."companyId",OLD."pointOfContactId",OLD."amountAmountMicros",OLD."amountCurrencyCode",OLD."closeDate",OLD."contractStartDate",OLD."contractEndDate",OLD."committedBenefits") THEN RETURN NEW; END IF;
        INSERT INTO public.portal_opportunity_reviews AS r(opportunity_id,team_id) VALUES(NEW.id,NEW."teamId")
        ON CONFLICT(opportunity_id) DO UPDATE SET team_id=EXCLUDED.team_id, evaluation_status='PENDING_REVIEW',
          evaluation_score=NULL,evaluation_note='',evaluated_by=NULL,evaluated_at=NULL,updated_at=now()
        WHERE r.team_id IS DISTINCT FROM EXCLUDED.team_id OR r.evaluation_status<>'PENDING_REVIEW';
        RETURN NEW;
      END $fn$;
      CREATE OR REPLACE FUNCTION ${schema}.esports_review_team() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF pg_trigger_depth()>1 THEN RETURN NEW; END IF;
        UPDATE ${schema}.opportunity SET "teamId"=NEW.team_id,"updatedAt"=now()
        WHERE id=NEW.opportunity_id AND "teamId" IS DISTINCT FROM NEW.team_id;
        RETURN NEW;
      END $fn$;
      CREATE OR REPLACE TRIGGER trg_esports_opportunity_review AFTER INSERT OR UPDATE ON ${schema}.opportunity
        FOR EACH ROW EXECUTE FUNCTION ${schema}.esports_opportunity_review();
      CREATE OR REPLACE TRIGGER trg_esports_review_team AFTER INSERT OR UPDATE OF team_id ON public.portal_opportunity_reviews
        FOR EACH ROW EXECUTE FUNCTION ${schema}.esports_review_team();
    `);

    // Only known demo deals with no prior routing, never overwrite a manual assignment.
    const demo = [
      ['baee07f6-4a24-45f1-9cda-2b5e2fb20ad4','ASUS ROG','GAM Esports','partner'],
      ['c184df82-5c88-4aa7-82ce-654fb798e4e2','Red Bull Vietnam','GAM Esports','partner'],
      ['7c59eef5-0ed1-46c0-a1da-fcceecf5ebb0','Logitech G Vietnam','Vikings Academy CS2','partner'],
      ['b2f6b835-84bf-46e8-9821-9b6796c61fe5','Logitech G Vietnam','GAM Esports','partner'],
      ['e010537e-6206-432c-b969-87430044671f','FPT Play','Nova Esports','tranngocmai'],
      ['351782fd-4641-4861-965f-d2d4c5046fc4','Qi Qi Studio','QiQi Valorant','tranngocmai']
    ].map(([id,company,team,staff])=>({id,company,team,email:staff+'@esportscrm.vn'}));
    if (!prior.length) {
      const assigned = await q(`WITH mapping AS (
          SELECT o.id,c.id AS cid,t.id AS tid,m.id AS mid FROM jsonb_to_recordset($1::jsonb) d(id uuid,company text,team text,email text)
          JOIN ${schema}.opportunity o ON o.id=d.id AND o."deletedAt" IS NULL AND o."teamId" IS NULL
          JOIN ${schema}.company c ON c.id=o."companyId" AND c.name=d.company AND c."deletedAt" IS NULL AND c."accountOwnerId" IS NULL
          JOIN ${schema}._team t ON t.name=d.team AND t."deletedAt" IS NULL
          JOIN ${schema}."workspaceMember" m ON m."userEmail"=d.email AND m."deletedAt" IS NULL
          JOIN ${schema}."workspaceMember" old ON old.id=o."ownerId" AND old."userEmail" IN (d.email,'admin@esportscrm.vn')
          WHERE NOT EXISTS(SELECT 1 FROM public.portal_opportunity_reviews r WHERE r.opportunity_id=o.id AND r.evaluation_status<>'PENDING_REVIEW')
        ), assigned AS (
          UPDATE ${schema}.company c SET "accountOwnerId"=x.mid,"updatedAt"=now() FROM mapping x WHERE c.id=x.cid RETURNING c.id
        ) UPDATE ${schema}.opportunity o SET "teamId"=x.tid,"ownerId"=x.mid,"updatedAt"=now() FROM mapping x WHERE o.id=x.id RETURNING o.name`,[JSON.stringify(demo)]);
      console.log('Cơ hội mẫu được liên kết:',assigned.length);
    }

    // Illustrate native multi-record targets once. Keep manual edits on subsequent runs.
    await q(`
      WITH deal AS (
        SELECT o.* FROM ${schema}.opportunity o JOIN ${schema}.company c ON c.id=o."companyId"
        JOIN ${schema}._team t ON t.id=o."teamId"
        WHERE o.id='baee07f6-4a24-45f1-9cda-2b5e2fb20ad4' AND c.name='ASUS ROG'
          AND t.name='GAM Esports' AND o."deletedAt" IS NULL AND o."pointOfContactId" IS NOT NULL
      ), work AS (
        INSERT INTO ${schema}.task (id,title,status,"assigneeId")
        SELECT 'fb341e2d-7acf-4b72-a5d6-811c03947e2a','Xác nhận danh sách thiết bị ASUS ROG với GAM Esports','TODO',"ownerId"
        FROM deal ON CONFLICT (id) DO NOTHING RETURNING id
      ), memo AS (
        INSERT INTO ${schema}.note (id,title,"bodyV2Markdown","bodyV2Tiptap")
        SELECT '790d2cdb-ceda-47a3-91b0-b4af59d6b850','Quyền lợi ASUS ROG · GAM Esports',"committedBenefits",
          jsonb_build_object('type','doc','attrs',jsonb_build_object('schemaVersion',1),'content',jsonb_build_array(
            jsonb_build_object('type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text',"committedBenefits")))))::text
        FROM deal WHERE nullif("committedBenefits",'') IS NOT NULL ON CONFLICT (id) DO NOTHING RETURNING id
      ), targets AS (
        SELECT x.* FROM deal d CROSS JOIN LATERAL (VALUES
          (d.id,NULL::uuid,NULL::uuid,NULL::uuid),(NULL,d."companyId",NULL,NULL),
          (NULL,NULL,d."pointOfContactId",NULL),(NULL,NULL,NULL,d."teamId")) x(opp,company,person,team)
      ), task_links AS (
        INSERT INTO ${schema}."taskTarget" ("taskId","targetOpportunityId","targetCompanyId","targetPersonId","targetTeamId")
        SELECT work.id,x.* FROM work CROSS JOIN targets x
      ) INSERT INTO ${schema}."noteTarget" ("noteId","targetOpportunityId","targetCompanyId","targetPersonId","targetTeamId")
        SELECT memo.id,x.* FROM memo CROSS JOIN targets x`);

    // Twenty stores overrides under the author application's universal identifier.
    const [{author}]=await q('SELECT "universalIdentifier" author FROM core.application WHERE id=$1',[app]);
    // Batch changes by entity. Override standard labels without changing API names.
    async function edit(table, rows, columns) {
      if (!rows.length) return;
      const assignments = Object.entries(columns).map(([col,type]) =>
        `"${col}"=CASE WHEN e.patch ? '${col}' THEN (e.patch->>'${col}')::${type} ELSE m."${col}" END`);
      await q(`UPDATE core."${table}" m SET ${assignments.join(',')},
          overrides=CASE WHEN m."applicationId"=$2 THEN m.overrides ELSE
            jsonb_set(coalesce(m.overrides,'{}'::jsonb),ARRAY[$3::text],coalesce(m.overrides->$3::text,'{}'::jsonb)||e.patch) END,
          "updatedAt"=now()
          FROM jsonb_to_recordset($1::jsonb) e(id uuid, patch jsonb)
          WHERE m.id=e.id AND m."workspaceId"=$4`, [JSON.stringify(rows),app,author,workspace]);
    }
    const patch=(id,props)=>({id,patch:props});
    const nav = await q(`SELECT n.id,n."targetObjectMetadataId" target,n.name,n.type FROM core."navigationMenuItem" n
        JOIN core."navigationMenuItem" p ON p.id=n."parentId" WHERE n."workspaceId"=$1 AND n."userWorkspaceId" IS NULL
        AND p.type='SECTION' AND p.id='30dd1c25-61d6-438b-9202-dbbfef5afc13'`,[workspace]);
    const menu=Object.keys(objects).map((key,position)=>patch(nav.find(n=>n.target===ids[key]).id,{position}));
    for (const folder of nav.filter(n=>n.type==='FOLDER' && ['Campaigns','Automations','Chiến dịch','Tự động hóa'].includes(n.name))) {
      const auto=['Automations','Tự động hóa'].includes(folder.name);
      menu.push(patch(folder.id,{name:auto?'Automations':'Campaigns',position:auto?8:9}));
    }
    await edit('navigationMenuItem',menu,{name:'text',position:'float8'});
    await edit('objectMetadata',objectRows.map(o=>{
      const [label,description]=objects[o.nameSingular];
      return patch(o.id,{labelSingular:label,labelPlural:objects[o.nameSingular][3],description,isLabelSyncedWithName:false});
    }),{labelSingular:'text',labelPlural:'text',description:'text',isLabelSyncedWithName:'boolean'});
    const fields=await q(`SELECT id,name,"objectMetadataId",options FROM core."fieldMetadata"
      WHERE "objectMetadataId"=ANY($1) AND "isActive"`,[Object.values(ids)]);
    const keyFor=id=>Object.keys(ids).find(k=>ids[k]===id);
    const field=(key,name)=>fields.find(f=>f.objectMetadataId===ids[key] && f.name===name);
    const common={createdAt:'Ngày tạo',updatedAt:'Cập nhật lần cuối',createdBy:'Người tạo',updatedBy:'Người cập nhật',noteTargets:'Ghi chú',taskTargets:'Công việc'};
    const edits=[];
    for (const f of fields) {
      const label=objects[keyFor(f.objectMetadataId)][2][f.name] || common[f.name];
      const description = f.name==='team' && f.objectMetadataId===ids.opportunity ? 'Để trống nếu tài trợ chung cho CLB.' :
        f.name==='opportunities' && f.objectMetadataId===ids.team ? 'Các cơ hội tài trợ dành riêng cho đội này.' : null;
      if (label) edits.push(patch(f.id,{label,isLabelSyncedWithName:false,...(description ? {description} : {})}));
      if (optionNames[f.name] && f.options) {
        const options=f.options.map(o=>({...o,label:optionNames[f.name][o.value]||o.label}));
        await q('UPDATE core."fieldMetadata" SET options=$2,"updatedAt"=now() WHERE id=$1',[f.id,JSON.stringify(options)]);
        await q(`UPDATE core."fieldMetadataOption" s SET
          label=CASE WHEN s."applicationId"=$3 THEN d.label ELSE s.label END,
          overrides=CASE WHEN s."applicationId"=$3 THEN s.overrides ELSE
            jsonb_set(coalesce(s.overrides,'{}'),ARRAY[$4::text],coalesce(s.overrides->$4::text,'{}')||jsonb_build_object('label',d.label)) END,"updatedAt"=now()
          FROM jsonb_to_recordset($2::jsonb) d(value text,label text) WHERE s."fieldMetadataId"=$1 AND s.value=d.value`,[f.id,JSON.stringify(options),app,author]);
      }
    }
    await edit('fieldMetadata',edits,{label:'text',description:'text',isLabelSyncedWithName:'boolean'});
    const views=await q(`SELECT * FROM core.view WHERE "objectMetadataId"=ANY($1) AND "isActive" AND NOT "isPrivate"
      AND type IN ('TABLE','KANBAN','FIELDS_WIDGET') AND ("key"='INDEX' OR type='FIELDS_WIDGET' OR name=ANY($2))`,
      [Object.values(ids),['All Companies','All People','All Teams','All Players','By Stage','By Status','Assigned to Me','All Tasks','All Notes','All Dashboards','Theo giai đoạn','Theo trạng thái','Giao cho tôi',...legacyViews,...Object.values(objects).map(o=>'Tất cả '+o[3])]]);
    const groups=await q('SELECT * FROM core."viewFieldGroup" WHERE "viewId"=ANY($1) AND "isActive"',[views.map(v=>v.id)]);
    const viewFields=await q('SELECT * FROM core."viewField" WHERE "viewId"=ANY($1) AND "isActive" AND "isCanonical"',[views.map(v=>v.id)]);
    const groupTitles={General:'Thông tin chính',Work:'Doanh nghiệp',Contact:'Liên hệ',Relations:'Đối tác và đội thụ hưởng',Business:'Kinh doanh',Deal:'Giá trị và tiến độ',Social:'Mạng xã hội',System:'Thông tin hệ thống'};
    const groupEdits=[],viewEdits=[],fieldEdits=[],missing=[];
    for(const v of views){
      const k=keyFor(v.objectMetadataId),groupList=groups.filter(g=>g.viewId===v.id);
      const widget=v.type==='FIELDS_WIDGET';
      if(!widget){
        const title=v.type==='KANBAN'?(k==='task'?'Theo trạng thái':'Theo giai đoạn'):
          (['Assigned to Me','Giao cho tôi'].includes(v.name)?'Giao cho tôi':v.key==='INDEX'?'Tất cả':'Tất cả '+objects[k][3]);
        viewEdits.push(patch(v.id,{name:title}));
      }
      for(const g of groupList){
        const title=k==='opportunity'&&g.position===2?'Thời hạn và quyền lợi':groupTitles[g.name];
        if(title)groupEdits.push(patch(g.id,{name:title}));
      }
      if(!tables[k])continue;
      const order=(v.type==='KANBAN'?'name company amount team owner closeDate':tables[k]).split(' ');
      const list=viewFields.filter(f=>f.viewId===v.id);
      for(const f of fields.filter(x=>x.objectMetadataId===v.objectMetadataId)){
        const item=list.find(x=>x.fieldMetadataId===f.id);
        const index=order.indexOf(f.name);
        if (!item && (index<0 || (widget && f.name==='name'))) continue;
        const changes={};
        if(widget){
          if(index>=0)changes.isVisible=true;
          if(['createdAt','createdBy','updatedAt','updatedBy'].includes(f.name))changes.isVisible=false;
          if (k==='company' && f.name==='partnerType') {
            changes.viewFieldGroupId=groupList.find(g=>g.position===0).id;
            changes.position=-1;
          }
          if(k==='opportunity' && f.name==='team'){
            changes.viewFieldGroupId=groupList.find(g=>g.position===1).id;
            changes.position=3;
          }
          if(k==='team'||k==='player') changes.position=index>=0?index:20+list.indexOf(item);
        }else{
          changes.isVisible=index>=0;
          changes.position=index>=0?index:order.length+list.indexOf(item);
          if(index>=0)changes.size=({name:k==='opportunity'?245:185,stage:130,gameTitle:115,amount:145,emails:225,opportunities:235,pointOfContactForOpportunities:235,committedBenefits:250})[f.name]||165;
        }
        if(!Object.keys(changes).length)continue;
        if(item)fieldEdits.push(patch(item.id,changes));
        else missing.push({view:v.id,field:f.id,group:changes.viewFieldGroupId||null,pos:changes.position,size:changes.size||180});
      }
    }
    await edit('view',viewEdits,{name:'text'});
    await edit('viewFieldGroup',groupEdits,{name:'text'});
    await edit('viewField',fieldEdits,{isVisible:'boolean',position:'float8',size:'int',viewFieldGroupId:'uuid'});
    if(missing.length) await q(`INSERT INTO core."viewField" ("universalIdentifier","workspaceId","applicationId","fieldMetadataId","viewId","viewFieldGroupId","isVisible","position","size","isSystemSideEffect")
      SELECT gen_random_uuid(),$1,$2,d.field,d.view,d."group",true,d.pos,d.size,true
      FROM jsonb_to_recordset($3::jsonb) d(field uuid,view uuid,"group" uuid,pos float8,size int)`,[workspace,app,JSON.stringify(missing)]);

    const widgets=await q(`SELECT w.id,w.configuration,w.position FROM core."pageLayoutWidget" w
      JOIN core."pageLayoutTab" t ON t.id=w."pageLayoutTabId" JOIN ${schema}.dashboard d ON d."pageLayoutId"=t."pageLayoutId"
      WHERE d.id=$1 AND w."workspaceId"=$2 AND w."deletedAt" IS NULL AND w."isActive" AND t."deletedAt" IS NULL`,[dashboard,workspace]);
    const titles={
      '0:0':'Giá trị đã ký (USD)', '0:4':'Đang theo đuổi (USD)', '0:8':'Tổng số đội tuyển',
      '2:0':'Giá trị theo giai đoạn · tất cả cơ hội (USD)', '2:6':'Số đội theo bộ môn',
      '8:0':'Giá trị theo đối tác · tất cả cơ hội (USD)', '8:6':'Trạng thái hợp đồng tuyển thủ'
    };
    const configs=widgets.map(w=>{
      const key=w.position.row+':'+w.position.column;
      if(!titles[key]) throw Error('Bố cục báo cáo đã thay đổi');
      const config=w.configuration;
      if(key==='0:4')config.filter={recordFilters:[{operand:'IS',fieldMetadataId:field('opportunity','stage').id,value:JSON.stringify(['NEW','SCREENING','MEETING'])}]};
      return {id:w.id,title:titles[key],config};
    });
    if(configs.length!==7) throw Error('Số biểu đồ đã thay đổi');
    await q(`UPDATE core."pageLayoutWidget" w SET title=d.title,configuration=d.config,"updatedAt"=now()
      FROM jsonb_to_recordset($1::jsonb) d(id uuid,title text,config jsonb) WHERE w.id=d.id`,[JSON.stringify(configs)]);
    await q(`UPDATE ${schema}.dashboard SET title='Tài trợ và đội hình',"updatedAt"=now() WHERE id=$1`,[dashboard]);
    await q('UPDATE core.workspace SET "metadataVersion"="metadataVersion"+1 WHERE id=$1',[workspace]);
    await q('COMMIT');
    console.log('Đã lưu cấu hình Twenty:',menu.length,'mục,',views.length,'chế độ xem,',configs.length,'biểu đồ.');
  }catch(err){
    await q('ROLLBACK');
    throw err;
  }finally{ db.release(); }
}
run().catch(err=>{console.error(err.code,err.message,err.where);process.exitCode=1;}).finally(()=>pool.end());

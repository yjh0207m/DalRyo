const assert = require('node:assert/strict');
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, getDocs, collection, updateDoc, serverTimestamp, Timestamp } = require('firebase/firestore');
const project = 'demo-dalryo';
async function signup() {
  const response = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({returnSecureToken: true}),
  });
  const data = await response.json();
  assert.ok(data.idToken, JSON.stringify(data));
  return {uid: data.localId, token: data.idToken};
}
async function call(user, action, data = {}, name = 'socialAction') {
  const response = await fetch(`http://127.0.0.1:5001/${project}/asia-northeast3/${name}`, {
    method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${user.token}`},
    body: JSON.stringify({data: {action, ...data}}), signal: AbortSignal.timeout(30000),
  });
  const result = await response.json();
  if (result.error) throw Object.assign(new Error(result.error.message), {code: result.error.status});
  assert.ok(response.ok, JSON.stringify(result));
  return result.result;
}
(async () => {
  const env = await initializeTestEnvironment({projectId: project});
  let passed = 0;
  const test = async (name, run) => {await run(); passed++;console.log(`PASS ${name}`);};
  const a = await signup(), b = await signup(), c = await signup();
  const prefs = {push:false, social:true, growth:true, stone:true};
  const read = async path => {let data; await env.withSecurityRulesDisabled(async ctx => {data=(await getDoc(doc(ctx.firestore(), path))).data();}); return data;};
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx => {
      for (const user of [a,b,c]) {
        await setDoc(doc(ctx.firestore(), `users/${user.uid}`), {uid:user.uid,display_name:user===a?'Alice':'Bob',pet_name:'달료',profile_image:null,region:'경기',dialect:'std',total_km:0,total_exp:0,follower_count:0,following_count:0,influencer_tier:'none',is_frozen:false,email:'private@example.test',phone:'private',notification_settings:prefs,created_at:Timestamp.now(),updated_at:Timestamp.now()});
        await setDoc(doc(ctx.firestore(), `users/${user.uid}/character/${user.uid}`), {uid:user.uid,pet_name:'달료',stage:'egg',character_type:'rabbit',exp:0});
      }
    });
    await test('account save synchronizes both names without granting growth', async () => {
      await call(a,null,{displayName:'Alice',petName:'동동',website:'',heightCm:null,weightKg:null,gender:null,region:'일본',dialect:'std',notifications:prefs,profileImage:null,total_exp:999},'saveAccountSettings');
      assert.equal((await read(`users/${a.uid}`)).region,'일본');
      assert.equal((await read(`users/${a.uid}`)).pet_name,'동동');
      assert.equal((await read(`users/${a.uid}/character/${a.uid}`)).pet_name,'동동');
      assert.equal((await read(`users/${a.uid}`)).total_exp,0);
    });
    await test('post creation is idempotent and author is canonical', async () => {
      const input={postId:'public-post',text:'hello',visibility:'public',uid:b.uid,author_name:'forged'};
      await call(a,'createPost',input); await call(a,'createPost',input);
      const post=await read('posts/public-post');assert.equal(post.uid,a.uid);assert.equal(post.author_name,'Alice');assert.equal(post.like_count,0);
      await assert.rejects(call(b,'createPost',input), {code:'PERMISSION_DENIED'});
    });
    await test('reports are idempotent, private to moderators and limited to visible content', async () => {
      const input = {postId:'public-post',targetType:'post',targetId:'public-post',reason:'spam'};
      await call(b,'report',input);
      await call(b,'report',{...input,reason:'abuse'});
      const reportPath = `reports/${b.uid}_post_${input.postId}`;
      assert.equal((await read(reportPath)).reason,'spam');
      await assert.rejects(getDoc(doc(env.authenticatedContext(b.uid).firestore(),reportPath)), {code:'permission-denied'});
      await assert.rejects(call(a,'report',input), {code:'INVALID_ARGUMENT'});
      await call(a,'createPost',{postId:'unseen-report',text:'private',visibility:'private'});
      await assert.rejects(call(b,'report',{...input,targetId:'unseen-report'}), {code:'NOT_FOUND'});
      await call(a,'comment',{postId:input.postId,commentId:'reported-comment',text:'hello'});
      await call(b,'report',{...input,targetType:'comment',targetId:'reported-comment'});
      const commentReport = await read(`reports/${b.uid}_comment_reported-comment`);
      assert.equal(commentReport.target_id,'reported-comment');
      await call(a,'deleteComment',{postId:input.postId,commentId:'reported-comment'});
    });
    await test('concurrent desired-like retries change count once', async () => {
      await Promise.all([call(b,'like',{postId:'public-post',active:true}),call(b,'like',{postId:'public-post',active:true})]);
      assert.equal((await read('posts/public-post')).like_count,1);
      await Promise.all([call(b,'like',{postId:'public-post',active:false}),call(b,'like',{postId:'public-post',active:false})]);
      assert.equal((await read('posts/public-post')).like_count,0);
    });
    await test('comments and replies retry safely, deletion decrements once', async () => {
      const input={postId:'public-post',commentId:'comment-one',text:'응원'};
      await call(b,'comment',input);await call(b,'comment',input);
      await assert.rejects(call(a,'comment',input),{code:'PERMISSION_DENIED'});
      await call(a,'comment',{...input,commentId:'reply-one',parentId:'comment-one'});
      assert.equal((await read('posts/public-post')).comment_count,2);
      await call(b,'deleteComment',{postId:'public-post',commentId:'comment-one'});
      await call(b,'deleteComment',{postId:'public-post',commentId:'comment-one'});
      assert.equal((await read('posts/public-post')).comment_count,0);
      // 댓글은 문서째 사라지고, 그 아래 답글도 함께 사라진다
      assert.equal(await read('posts/public-post/comments/comment-one'),undefined);
      assert.equal(await read('posts/public-post/comments/reply-one'),undefined);
    });
    await test('private and follower visibility enforce real relationship', async () => {
      await call(a,'createPost',{postId:'private-post',text:'private',visibility:'private'});
      await call(a,'createPost',{postId:'followers-post',text:'friends',visibility:'followers'});
      await assert.rejects(call(b,'post',{postId:'private-post'}));
      await assert.rejects(call(b,'post',{postId:'followers-post'}));
      await call(b,'follow',{uid:a.uid,following:true});await call(b,'follow',{uid:a.uid,following:true});
      assert.equal((await read(`users/${a.uid}`)).follower_count,1);
      assert.equal((await read(`users/${b.uid}`)).following_count,1);
      assert.ok((await call(b,'post',{postId:'followers-post'})).post);
      await assert.rejects(call(b,'post',{postId:'private-post'}));
      const feed=await call(b,'followingFeed');assert.ok(feed.posts.some(p=>p.post_id==='followers-post'));assert.ok(!feed.posts.some(p=>p.post_id==='private-post'));
      await call(b,'follow',{uid:a.uid,following:false});await call(b,'follow',{uid:a.uid,following:false});
      assert.equal((await read(`users/${a.uid}`)).follower_count,0);
    });
    await test('a post tags only mutual friends as people who ran together', async () => {
      await call(a,'follow',{uid:c.uid,following:true});await call(c,'follow',{uid:a.uid,following:true});
      // 같은 사람을 두 번, 나 자신을 넣어도 한 번만 남고 나는 빠진다. 이름은 서버가 채운다
      await call(a,'createPost',{postId:'tagged-post',text:'together',visibility:'public',withUids:[c.uid,c.uid,a.uid],with_runners:[{uid:b.uid,display_name:'forged'}]});
      const post=await read('posts/tagged-post');
      assert.deepEqual(post.with_runners,[{uid:c.uid,display_name:'Bob'}]);assert.equal(post.share_count,0);
      // 서로 팔로우하지 않는 사람은 태그할 수 없다
      await assert.rejects(call(a,'createPost',{postId:'tagged-stranger',text:'x',visibility:'public',withUids:[b.uid]}),{code:'PERMISSION_DENIED'});
      assert.equal(await read('posts/tagged-stranger'),undefined);
      await assert.rejects(call(a,'createPost',{postId:'tagged-many',text:'x',visibility:'public',withUids:Array.from({length:11},(_,i)=>`u${i}`)}),{code:'INVALID_ARGUMENT'});
      await call(a,'follow',{uid:c.uid,following:false});await call(c,'follow',{uid:a.uid,following:false});
    });
    await test('shares count once per person and only on public posts', async () => {
      await call(b,'share',{postId:'public-post'});await call(b,'share',{postId:'public-post'});
      await call(c,'share',{postId:'public-post'});
      assert.equal((await read('posts/public-post')).share_count,2);
      await assert.rejects(call(b,'share',{postId:'private-post'}),{code:'PERMISSION_DENIED'});
      await assert.rejects(call(b,'share',{postId:'followers-post'}),{code:'PERMISSION_DENIED'});
    });
    await test('profile exposes pet and brief runs without locations or private account fields', async () => {
      await env.withSecurityRulesDisabled(async ctx => {
        await updateDoc(doc(ctx.firestore(),`users/${a.uid}/character/${a.uid}`),{stage:'child',exp:100,private_note:'not-public'});
        await setDoc(doc(ctx.firestore(),'runs/profile-summary-run'),{uid:a.uid,started_at:Timestamp.now(),distance_km:3,duration_sec:1200,avg_pace_sec:400,route:[{lat:37.5,lng:127}],private_note:'not-public'});
      });
      const response=await call(b,'profile',{uid:a.uid});
      assert.equal(response.pet.character_type,'rabbit');assert.equal(response.pet.stage,'child');
      assert.equal(response.run_count,1);assert.equal(response.recent_runs[0].distance_km,3);
      const json=JSON.stringify(response);assert.ok(!json.includes('not-public'));assert.ok(!json.includes('route'));assert.ok(!json.includes('lat'));assert.ok(!json.includes('private@example'));
    });
    await test('connections paginate real follows and return only public users', async () => {
      await env.withSecurityRulesDisabled(async ctx => {
        const db=ctx.firestore();
        await Promise.all(Array.from({length:32},async (_,i)=>{
          const peer=`list-peer-${String(i).padStart(2,'0')}`;
          await setDoc(doc(db,`users/${peer}`),{display_name:peer,total_km:i,email:'not-public@example.test',phone:'not-public',fcm_token:'not-public',following_count:0,follower_count:1});
          await setDoc(doc(db,`follows/${c.uid}_${peer}`),{follower_id:c.uid,following_id:peer,created_at:Timestamp.now()});
        }));
      });
      const first=await call(b,'connections',{uid:c.uid,kind:'following'});
      assert.equal(first.users.length,30);assert.ok(first.cursor);
      const second=await call(b,'connections',{uid:c.uid,kind:'following',cursor:first.cursor});
      assert.equal(second.users.length,2);assert.equal(second.cursor,null);
      assert.equal(new Set([...first.users,...second.users].map(p=>p.uid)).size,32);
      assert.ok(!JSON.stringify(first).includes('not-public'));
      const followers=await call(b,'connections',{uid:'list-peer-00',kind:'followers'});
      assert.equal(followers.users[0].uid,c.uid);
      await assert.rejects(call(b,'connections',{uid:c.uid,kind:'unknown'}));
      await assert.rejects(call(b,'connections',{uid:c.uid,kind:'following',cursor:'../../users'}));
    });
    await test('public profile DTO excludes account PII', async () => {
      const response=await call(b,'profile',{uid:a.uid});
      const json=JSON.stringify(response);assert.ok(!json.includes('private@example.test'));assert.ok(!json.includes('phone'));assert.ok(!json.includes('notification_settings'));
    });
    await test('own bookmarks can be removed after visibility is revoked', async () => {
      await call(b,'bookmark',{postId:'public-post',active:true});
      await call(a,'editPost',{postId:'public-post',text:'hidden',visibility:'private'});
      await assert.rejects(call(b,'post',{postId:'public-post'}));
      await call(b,'bookmark',{postId:'public-post',active:false});
      assert.equal(await read(`bookmarks/${b.uid}_public-post`),undefined);
      await assert.rejects(call(b,'deletePost',{postId:'public-post'}));
    });
    await test('cross-account images and missing reply parents are rejected', async () => {
      await assert.rejects(call(b,'createPost',{postId:'bad-image',text:'photo',visibility:'public',imageUrl:`https://firebasestorage.googleapis.com/v0/b/${project}.firebasestorage.app/o/posts%2F${a.uid}%2Fphoto.jpg?alt=media`}));
      await assert.rejects(call(b,'comment',{postId:'followers-post',commentId:'bad-reply',text:'reply',parentId:'missing'}));
    });
    const roomCall=(u,action,data={})=>call(u,action,data,'roomAction');
    await test('only mutual friends can be asked, and only invited friends can join or read',async()=>{
      await call(a,'follow',{uid:b.uid,following:true});await call(b,'follow',{uid:a.uid,following:true});
      await call(a,'follow',{uid:c.uid,following:true});
      const friends=await roomCall(a,'friends');assert.deepEqual(friends.friends.map(f=>f.uid),[b.uid]);
      const options={roomId:'room-one',title:'Together QA',goalKm:5,inviteUids:[b.uid]};
      await assert.rejects(roomCall(a,'create',{...options,roomId:'room-zero',inviteUids:[c.uid]}),{code:'PERMISSION_DENIED'});
      await roomCall(a,'create',options);await roomCall(a,'create',options);
      const room=await read('together_rooms/room-one');
      assert.equal(room.member_count,1);assert.equal(room.capacity,2);assert.deepEqual(room.invited,[b.uid]);
      assert.equal((await read(`users/${b.uid}/room_invites/room-one`)).host_uid,a.uid);
      assert.equal((await read(`users/${b.uid}/notifications/room_invite_room-one`)).type,'room_invite');
      await assert.rejects(roomCall(a,'create',{...options,roomId:'room-two'}));
      await assert.rejects(roomCall(c,'join',{roomId:'room-one'}),{code:'PERMISSION_DENIED'});
      await assert.rejects(getDoc(doc(env.authenticatedContext(c.uid).firestore(),'together_rooms/room-one')));
      await getDoc(doc(env.authenticatedContext(b.uid).firestore(),'together_rooms/room-one'));
      const inbox=await roomCall(b,'invites');assert.deepEqual(inbox.invites.map(i=>i.room_id),['room-one']);
      await roomCall(b,'join',{roomId:'room-one'});await roomCall(b,'join',{roomId:'room-one'});
      const joined=await read('together_rooms/room-one');assert.equal(joined.member_count,2);assert.deepEqual(joined.invited,[]);
      assert.equal(await read(`users/${b.uid}/room_invites/room-one`),undefined);
    });
    await test('only the host starts and progress cannot impersonate or decrease',async()=>{
      await assert.rejects(roomCall(b,'start',{roomId:'room-one'}),{code:'PERMISSION_DENIED'});
      await roomCall(a,'start',{roomId:'room-one'});await roomCall(a,'start',{roomId:'room-one'});
      const client=env.authenticatedContext(b.uid).firestore();
      const progress={current_km:1,pace_sec:330,state:'active',updated_at:serverTimestamp()};
      await updateDoc(doc(client,`together_rooms/room-one/members/${b.uid}`),progress);
      await assert.rejects(updateDoc(doc(client,`together_rooms/room-one/members/${b.uid}`),{...progress,current_km:0.9}));
      await assert.rejects(updateDoc(doc(client,`together_rooms/room-one/members/${a.uid}`),progress));
      await assert.rejects(updateDoc(doc(client,`together_rooms/room-one/members/${b.uid}`),{...progress,state:'finished'}));
    });
    await test('finish is idempotent, late updates cannot resurrect, host leaving closes the room',async()=>{
      await assert.rejects(roomCall(b,'finish',{roomId:'room-one',km:1.2,pace:340,durationSec:0}),{code:'INVALID_ARGUMENT'});
      await roomCall(b,'finish',{roomId:'room-one',km:1.2,pace:340,durationSec:408});
      await roomCall(b,'finish',{roomId:'room-one',km:1.2,pace:340,durationSec:409});
      assert.equal((await read(`together_rooms/room-one/members/${b.uid}`)).duration_sec,408);
      const client=env.authenticatedContext(b.uid).firestore();
      await assert.rejects(updateDoc(doc(client,`together_rooms/room-one/members/${b.uid}`),{current_km:1.3,pace_sec:300,state:'active',updated_at:serverTimestamp()}));
      await roomCall(a,'leave',{roomId:'room-one'});await roomCall(a,'leave',{roomId:'room-one'});
      const room=await read('together_rooms/room-one');assert.equal(room.host_uid,b.uid);assert.equal(room.status,'finished');assert.equal(room.member_count,1);
      await roomCall(b,'leave',{roomId:'room-one'});
      assert.equal(await read(`users/${b.uid}/room/active`),undefined);
    });
    await test('declining frees the seat, and the host can call more friends before starting',async()=>{
      await call(c,'follow',{uid:a.uid,following:true});
      await roomCall(a,'create',{roomId:'room-three',title:'Again',goalKm:3,inviteUids:[b.uid]});
      await roomCall(b,'decline',{roomId:'room-three'});await roomCall(b,'decline',{roomId:'room-three'});
      let room=await read('together_rooms/room-three');assert.deepEqual(room.invited,[]);assert.equal(room.capacity,1);
      assert.equal(await read(`users/${b.uid}/room_invites/room-three`),undefined);
      await assert.rejects(roomCall(b,'join',{roomId:'room-three'}),{code:'PERMISSION_DENIED'});
      await assert.rejects(roomCall(b,'invite',{roomId:'room-three',inviteUids:[a.uid]}),{code:'PERMISSION_DENIED'});
      await roomCall(a,'invite',{roomId:'room-three',inviteUids:[c.uid]});
      room=await read('together_rooms/room-three');assert.deepEqual(room.invited,[c.uid]);assert.equal(room.capacity,2);
      await roomCall(a,'start',{roomId:'room-three'});
      assert.equal(await read(`users/${c.uid}/room_invites/room-three`),undefined);
      await assert.rejects(roomCall(c,'join',{roomId:'room-three'}),{code:'PERMISSION_DENIED'});
      await roomCall(a,'leave',{roomId:'room-three'});
    });

    const parkCall=(u,action,data={})=>call(u,action,data,'parkAction');
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await setDoc(doc(db,'parks/qa-park'),{park_id:'qa-park',name:'Local QA park',lat:37.55,lng:126.95,address:''});
      await setDoc(doc(db,'parks/other-park'),{park_id:'other-park',name:'Other QA park',lat:38,lng:127,address:''});
      await setDoc(doc(db,'parks/qa-park/courses/three'),{name:'3km QA course',distance_km:3,route:[{lat:37.55,lng:126.95},{lat:37.56,lng:126.96}]});
      await setDoc(doc(db,'parks/other-park/courses/foreign'),{distance_km:5,route:[]});
      await setDoc(doc(db,'park_search_cache/37.55_126.95'),{parks:[{park_id:'qa-park',name:'Local QA park',lat:37.55,lng:126.95,address:''},{park_id:'far',name:'Far park',lat:39,lng:127,address:''}],updated_at:Timestamp.now()});
    });
    await test('nearby cache filters distance, real courses are returned, coordinates are validated',async()=>{
      const response=await parkCall(a,'nearby',{lat:37.55,lng:126.95});
      assert.deepEqual(response.parks.map(p=>p.park_id),['qa-park']);assert.equal(response.stale,false);
      const courses=await parkCall(a,'courses',{parkId:'qa-park'});assert.equal(courses.courses[0].course_id,'three');assert.equal(courses.courses[0].route.length,2);
      await assert.rejects(parkCall(a,'nearby',{lat:'37;out;',lng:126}),{code:'INVALID_ARGUMENT'});
    });
    await test('run references must point to an existing park and its own course',async()=>{
      const client=env.authenticatedContext(a.uid).firestore();
      const make=id=>({run_id:id,uid:a.uid,goal_type:'distance',goal_value:3,started_at:Timestamp.fromMillis(Date.now()-600000),ended_at:serverTimestamp(),created_at:serverTimestamp(),duration_sec:600,distance_km:1,avg_pace_sec:600,avg_speed_kmh:6,calories:60,route:[],exp_earned:0});
      await assert.rejects(setDoc(doc(client,'runs/invalid-park'),{...make('invalid-park'),park_id:'missing'}));
      await assert.rejects(setDoc(doc(client,'runs/wrong-course'),{...make('wrong-course'),park_id:'qa-park',course_id:'foreign'}));
      await assert.rejects(setDoc(doc(client,'runs/orphan-course'),{...make('orphan-course'),course_id:'three'}));
      await assert.rejects(setDoc(doc(client,'runs/invalid-cadence'),{...make('invalid-cadence'),avg_cadence_spm:301}));
      await setDoc(doc(client,'runs/qa-park-run'),{...make('qa-park-run'),park_id:'qa-park',course_id:'three',avg_cadence_spm:168,km_splits_sec:[600]});
      assert.deepEqual((await getDoc(doc(client,'runs/qa-park-run'))).get('km_splits_sec'),[600]);
      await assert.rejects(setDoc(doc(client,'parks/qa-park/weeks/forged/runners/forged'),{distance_km:999}));
    });
    await test('weekly park distance is credited once and suspicious runs are excluded',async()=>{
      const backendRequire=require('node:module').createRequire(require('node:path').resolve(__dirname,'../functions/package.json'));
      const {initializeApp:getAdminApp}=backendRequire('firebase-admin/app');
      const {getFirestore:getAdminDb}=backendRequire('firebase-admin/firestore');
      const admin=getAdminDb(getAdminApp({projectId:project}));
      const {onRunCreate}=require('../functions/lib/onRunCreate');
      const snapshot=await admin.doc('runs/qa-park-run').get();
      await Promise.all([onRunCreate.run({data:snapshot}),onRunCreate.run({data:snapshot})]);
      const ranks=await parkCall(b,'rankings',{parkId:'qa-park'});
      assert.equal(ranks.runners.length,1);assert.equal(ranks.runners[0].distance_km,1);assert.equal(ranks.runners[0].run_count,1);
      const client=env.authenticatedContext(a.uid).firestore();
      const id='qa-fast-run';await setDoc(doc(client,`runs/${id}`),{run_id:id,uid:a.uid,goal_type:'free',goal_value:null,started_at:Timestamp.fromMillis(Date.now()-600000),ended_at:serverTimestamp(),created_at:serverTimestamp(),duration_sec:600,distance_km:10,avg_pace_sec:60,avg_speed_kmh:60,calories:600,route:[],exp_earned:0,park_id:'qa-park'});
      await onRunCreate.run({data:await admin.doc(`runs/${id}`).get()});
      assert.equal((await parkCall(b,'rankings',{parkId:'qa-park'})).runners[0].distance_km,1);
      assert.equal((await read(`runs/${id}`)).flagged,true);
      await assert.rejects(getDoc(doc(env.authenticatedContext(b.uid).firestore(),'runs/qa-park-run')));
    });

    const items=(u,action,data={})=>call(u,action,data,'inventoryAction');
    await test('starter grants retry once, ownership and equipment stay private and server-owned',async()=>{
      const results=await Promise.all([items(b,'list'),items(b,'list')]);
      assert.deepEqual(results[0].owned.sort(),['gold-stars','mint-glow']);
      assert.equal(results[0].totalKm,0);
      const acquired=(await read(`users/${b.uid}/inventory/mint-glow`)).acquired_at.toMillis();
      await items(b,'list');
      assert.equal((await read(`users/${b.uid}/inventory/mint-glow`)).acquired_at.toMillis(),acquired);
      await assert.rejects(items(b,'equip',{itemId:'pink-petals',totalKm:999,uid:a.uid}),{code:'PERMISSION_DENIED'});
      await assert.rejects(items(b,'equip',{itemId:'../gold-stars'}),{code:'INVALID_ARGUMENT'});
      await assert.rejects(items(b,'unequip',{slot:'__proto__'}),{code:'INVALID_ARGUMENT'});
      const client=env.authenticatedContext(b.uid).firestore();
      await assert.rejects(setDoc(doc(client,`users/${b.uid}/inventory/pink-petals`),{item_id:'pink-petals'}));
      await assert.rejects(updateDoc(doc(client,`users/${b.uid}/character/${b.uid}`),{equipped:{accessory:'pink-petals'}}));
      await assert.rejects(getDoc(doc(env.authenticatedContext(c.uid).firestore(),`users/${b.uid}/inventory/mint-glow`)));
    });
    await test('equipping derives the correct slot, preserves other slots, and survives a fresh read',async()=>{
      await Promise.all([items(b,'equip',{itemId:'gold-stars',slot:'top'}),items(b,'equip',{itemId:'mint-glow'})]);
      assert.deepEqual((await items(b,'list')).equipped,{back:'mint-glow',accessory:'gold-stars'});
      await items(b,'equip',{itemId:'gold-stars'});
      const unlinked=await items(b,'unequip',{slot:'accessory'});
      assert.deepEqual(unlinked.equipped,{back:'mint-glow'});
      assert.deepEqual((await read(`users/${b.uid}/character/${b.uid}`)).equipped,{back:'mint-glow'});
      assert.equal((await read(`users/${b.uid}/character/${b.uid}`)).exp,0);
    });
    await test('distance unlocks use authoritative mileage and replace only the matching slot',async()=>{
      await env.withSecurityRulesDisabled(async ctx=>{await updateDoc(doc(ctx.firestore(),`users/${b.uid}`),{total_km:5});});
      const state=await items(b,'list');assert.ok(state.owned.includes('peach-glow'));assert.ok(!state.owned.includes('pink-petals'));
      await items(b,'equip',{itemId:'peach-glow'});assert.equal((await items(b,'list')).equipped.back,'peach-glow');
      await assert.rejects(items(b,'equip',{itemId:'pink-petals'}),{code:'PERMISSION_DENIED'});
      await env.withSecurityRulesDisabled(async ctx=>{await updateDoc(doc(ctx.firestore(),`users/${b.uid}`),{total_km:10});});
      await items(b,'equip',{itemId:'pink-petals'});
      assert.deepEqual((await items(b,'list')).equipped,{back:'peach-glow',accessory:'pink-petals'});
    });

    await test('user id: saving claims it, a taken id is refused, and changing it frees the old one',async()=>{
      const save=(user,displayName,userId)=>call(user,null,{displayName,petName:'달료',website:'',heightCm:null,weightKg:null,gender:null,region:'경기',dialect:'std',notifications:prefs,profileImage:null,userId},'saveAccountSettings');
      await save(a,'Alice','@Alice_Run');
      assert.equal((await read(`users/${a.uid}`)).user_id,'alice_run');
      assert.equal((await read('handles/alice_run')).uid,a.uid);
      await assert.rejects(save(b,'Bob','alice_run'),{code:'ALREADY_EXISTS',message:/이미 사용 중/});
      assert.equal((await read(`users/${b.uid}`)).user_id,undefined);
      // 저장이 거절되면 닉네임 같은 다른 항목도 바뀌지 않는다
      await assert.rejects(save(b,'바뀌면안됨','alice_run'),{code:'ALREADY_EXISTS'});
      assert.equal((await read(`users/${b.uid}`)).display_name,'Bob');
      await save(a,'Alice','alice_run');
      assert.equal((await read('handles/alice_run')).uid,a.uid);
      await save(a,'Alice','alice_two');
      assert.equal(await read('handles/alice_run'),undefined);
      assert.equal((await read('handles/alice_two')).uid,a.uid);
      await save(b,'Bob','alice_run');
      assert.equal((await read('handles/alice_run')).uid,b.uid);
      // 빈 칸은 "바꾸지 않음"이고, 형식이 틀리면 거절한다
      await save(a,'Alice','');
      assert.equal((await read(`users/${a.uid}`)).user_id,'alice_two');
      await assert.rejects(save(a,'Alice','no spaces'),{code:'INVALID_ARGUMENT'});
    });
    await test('user id: profiles show it and search finds it with @',async()=>{
      assert.equal((await call(c,'profile',{uid:a.uid})).profile.user_id,'alice_two');
      assert.equal((await call(c,'profile',{uid:c.uid})).profile.user_id,null);
      const found=await call(c,'search',{query:'@Alice_T'});
      assert.deepEqual(found.users.map(u=>u.uid),[a.uid]);
      assert.equal(found.users[0].user_id,'alice_two');
      assert.ok((await call(c,'search',{query:'Alice'})).users.some(u=>u.uid===a.uid));
      assert.deepEqual((await call(c,'search',{query:'@nobody_here'})).users,[]);
    });
    await test('feed is who I follow plus some recommendations, explore is only who I do not follow',async()=>{
      const me=await signup(),friend=await signup(),stranger=await signup();
      await env.withSecurityRulesDisabled(async ctx=>{
        for(const user of [me,friend,stranger]){
          await setDoc(doc(ctx.firestore(),`users/${user.uid}`),{uid:user.uid,display_name:'Feed',pet_name:'달료',profile_image:null,region:'경기',dialect:'std',total_km:0,total_exp:0,follower_count:0,following_count:0,influencer_tier:'none',is_frozen:false,notification_settings:prefs,created_at:Timestamp.now(),updated_at:Timestamp.now()});
        }
      });
      const all=async(user,action,seed=7)=>{
        const ids=[];let offset=0;
        for(;;){const page=await call(user,action,{offset,seed});ids.push(...page.posts.map(p=>p.post_id));offset+=page.posts.length;if(!page.hasMore)break;}
        return ids;
      };
      await call(me,'follow',{uid:friend.uid,following:true});
      await call(me,'createPost',{postId:'feed-mine',text:'mine',visibility:'public'});
      await call(me,'createPost',{postId:'feed-mine-private',text:'mine',visibility:'private'});
      for(const visibility of ['public','followers','private'])await call(friend,'createPost',{postId:`feed-friend-${visibility}`,text:'friend',visibility});
      for(const visibility of ['public','followers','private'])await call(stranger,'createPost',{postId:`feed-stranger-${visibility}`,text:'stranger',visibility});
      await call(stranger,'createPost',{postId:'feed-stranger-gone',text:'gone',visibility:'public'});
      await call(stranger,'deletePost',{postId:'feed-stranger-gone'});
      const home=await all(me,'homeFeed');
      for(const id of ['feed-mine','feed-friend-public','feed-friend-followers','feed-stranger-public'])assert.ok(home.includes(id),`home should have ${id}`);
      for(const id of ['feed-mine-private','feed-friend-private','feed-stranger-followers','feed-stranger-private','feed-stranger-gone'])assert.ok(!home.includes(id),`home should not have ${id}`);
      assert.equal(new Set(home).size,home.length);
      // 내가 올린 글과 팔로우한 사람의 글이 추천 글보다 먼저 나온다
      assert.ok(home.indexOf('feed-friend-public')<home.indexOf('feed-stranger-public'));
      const explore=await all(me,'exploreFeed');
      assert.ok(explore.includes('feed-stranger-public'));
      for(const id of explore)assert.ok(!/^feed-(mine|friend)/.test(id),`explore should not have ${id}`);
      for(const id of ['feed-stranger-followers','feed-stranger-private','feed-stranger-gone'])assert.ok(!explore.includes(id));
      assert.deepEqual(await all(me,'exploreFeed'),explore);
      // 팔로우하면 탐색에서 빠지고, 그 사람의 팔로워 공개 글이 피드에 들어온다
      await call(me,'follow',{uid:stranger.uid,following:true});
      assert.ok(!(await all(me,'exploreFeed')).includes('feed-stranger-public'));
      assert.ok((await all(me,'homeFeed')).includes('feed-stranger-followers'));
      await call(me,'follow',{uid:stranger.uid,following:false});
      assert.ok((await all(me,'exploreFeed')).includes('feed-stranger-public'));
      // 아직 아무도 팔로우하지 않고 글도 없는 사람의 피드는 비지 않고 추천 글로 채워진다
      const newcomer=await signup();
      await env.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),`users/${newcomer.uid}`),{uid:newcomer.uid,display_name:'New',pet_name:'달료',region:'경기',dialect:'std',total_km:0,total_exp:0,follower_count:0,following_count:0,influencer_tier:'none',is_frozen:false,created_at:Timestamp.now(),updated_at:Timestamp.now()});});
      assert.ok((await all(newcomer,'homeFeed')).includes('feed-stranger-public'));
    });

    await test('search puts people I follow first, then people who follow me, then strangers',async()=>{
      const me=await signup(),stranger=await signup(),fan=await signup(),friend=await signup(),mutual=await signup();
      const names=[[stranger,'Zq가'],[fan,'Zq나'],[friend,'Zq다'],[mutual,'Zq라'],[me,'Zq마']];
      await env.withSecurityRulesDisabled(async ctx=>{
        for(const [user,name] of names)await setDoc(doc(ctx.firestore(),`users/${user.uid}`),{uid:user.uid,display_name:name,pet_name:'달료',profile_image:null,region:'경기',dialect:'std',total_km:0,total_exp:0,follower_count:0,following_count:0,influencer_tier:'none',is_frozen:false,notification_settings:prefs,created_at:Timestamp.now(),updated_at:Timestamp.now()});
      });
      await call(me,'follow',{uid:friend.uid,following:true});
      await call(me,'follow',{uid:mutual.uid,following:true});
      await call(fan,'follow',{uid:me.uid,following:true});
      await call(mutual,'follow',{uid:me.uid,following:true});
      const found=(await call(me,'search',{query:'Zq'})).users;
      const byName=Object.fromEntries(found.map(u=>[u.display_name,u.relation]));
      assert.equal(byName['Zq다'],'following');
      assert.equal(byName['Zq라'],'following');
      assert.equal(byName['Zq나'],'follower');
      assert.equal(byName['Zq가'],'none');
      // 이름순(가나다라)이 아니라 관계 순서: 팔로잉(다, 라) > 나를 팔로우(나) > 모르는 사람(가)
      assert.deepEqual(found.filter(u=>u.uid!==me.uid).map(u=>u.display_name),['Zq다','Zq라','Zq나','Zq가']);
      // 랭킹 등 다른 목록은 관계 정보를 붙이지 않는다
      assert.equal((await call(me,'rankings')).users.every(u=>u.relation===undefined),true);
    });

    await test('public author lookup returns current photo for old posts and never private fields', async () => {
      await env.withSecurityRulesDisabled(async ctx => {
        await updateDoc(doc(ctx.firestore(), `users/${a.uid}`), {profile_image:'https://example.test/current-avatar.jpg'});
      });
      const result=await call(b,'publicProfiles',{uids:[a.uid,a.uid,'deleted-user']});
      assert.equal(result.users.length,1);
      assert.equal(result.users[0].profile_image,'https://example.test/current-avatar.jpg');
      for(const key of ['phone','email','fcm_token','notification_settings'])assert.equal(result.users[0][key],undefined);
      await env.withSecurityRulesDisabled(async ctx => {
        await updateDoc(doc(ctx.firestore(), `users/${a.uid}`), {profile_image:null});
      });
      assert.equal((await call(b,'publicProfiles',{uids:[a.uid]})).users[0].profile_image,null);
      for(const uids of [[],Array(31).fill(a.uid),['../users'],[123]])await assert.rejects(call(b,'publicProfiles',{uids}));
    });
    const socialUser=async name=>{
      const user=await signup();
      await env.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),`users/${user.uid}`),{uid:user.uid,display_name:name,pet_name:'달료',profile_image:null,region:'경기',dialect:'std',total_km:0,total_exp:0,follower_count:0,following_count:0,influencer_tier:'none',is_frozen:false,notification_settings:prefs,created_at:Timestamp.now(),updated_at:Timestamp.now()});});
      return user;
    };
    await test('deleting a comment removes its whole branch and only that branch, and the count follows',async()=>{
      const owner=await socialUser('글쓴이'),one=await socialUser('하나'),two=await socialUser('둘');
      await call(owner,'createPost',{postId:'thread-post',text:'글',visibility:'public'});
      const comment=(user,commentId,parentId=null)=>call(user,'comment',{postId:'thread-post',commentId,text:commentId,parentId});
      await comment(one,'root-a');await comment(two,'root-b');
      await comment(two,'reply-a1','root-a');await comment(one,'reply-a2','reply-a1');await comment(two,'reply-b1','root-b');
      assert.equal((await read('posts/thread-post')).comment_count,5);
      // 답글에는 누구에게 단 답글인지 이름이 남는다
      assert.equal((await read('posts/thread-post/comments/reply-a1')).reply_to_name,'하나');
      assert.equal((await read('posts/thread-post/comments/reply-a2')).reply_to_name,'둘');
      assert.equal((await read('posts/thread-post/comments/root-a')).reply_to_name,null);
      // 남의 댓글은 지울 수 없지만, 글쓴이는 지울 수 있다
      await assert.rejects(call(two,'deleteComment',{postId:'thread-post',commentId:'root-a'}),{code:'PERMISSION_DENIED'});
      await call(one,'deleteComment',{postId:'thread-post',commentId:'reply-a2'});
      assert.equal(await read('posts/thread-post/comments/reply-a2'),undefined);
      assert.equal((await read('posts/thread-post')).comment_count,4);
      await comment(one,'reply-a3','reply-a1');
      await call(owner,'deleteComment',{postId:'thread-post',commentId:'root-a'});
      for(const id of ['root-a','reply-a1','reply-a3'])assert.equal(await read(`posts/thread-post/comments/${id}`),undefined,id);
      for(const id of ['root-b','reply-b1'])assert.ok(await read(`posts/thread-post/comments/${id}`),id);
      assert.equal((await read('posts/thread-post')).comment_count,2);
      // 이미 지운 댓글을 또 지워도 숫자가 줄지 않고, 지운 댓글에는 답글을 달 수 없다
      await call(owner,'deleteComment',{postId:'thread-post',commentId:'root-a'});
      assert.equal((await read('posts/thread-post')).comment_count,2);
      await assert.rejects(comment(two,'late-reply','root-a'),{code:'NOT_FOUND'});
    });
    await test('a post marked as not wanted leaves my feed and explore, but nobody else’s',async()=>{
      const me=await socialUser('나'),other=await socialUser('다른'),author=await socialUser('글쓴이');
      await call(me,'follow',{uid:author.uid,following:true});
      await call(author,'createPost',{postId:'hide-followed',text:'글',visibility:'public'});
      const stranger=await socialUser('모름');
      await call(stranger,'createPost',{postId:'hide-explore',text:'글',visibility:'public'});
      const ids=async(user,action)=>{const list=[];let offset=0;for(;;){const page=await call(user,action,{offset,seed:3});list.push(...page.posts.map(p=>p.post_id));offset+=page.posts.length;if(!page.hasMore)break;}return list;};
      assert.ok((await ids(me,'homeFeed')).includes('hide-followed'));
      assert.ok((await ids(me,'exploreFeed')).includes('hide-explore'));
      await call(me,'hidePost',{postId:'hide-followed'});
      await call(me,'hidePost',{postId:'hide-explore'});
      assert.ok(!(await ids(me,'homeFeed')).includes('hide-followed'));
      assert.ok(!(await ids(me,'exploreFeed')).includes('hide-explore'));
      assert.ok((await ids(other,'exploreFeed')).includes('hide-followed'));
    });
    await test('blocking cuts both follows, hides each other everywhere, stops reactions, and can be undone',async()=>{
      const me=await socialUser('차단자Zk'),them=await socialUser('상대Zk'),bystander=await socialUser('제삼자Zk');
      await call(me,'follow',{uid:them.uid,following:true});
      await call(them,'follow',{uid:me.uid,following:true});
      await call(me,'follow',{uid:bystander.uid,following:true});
      await call(them,'createPost',{postId:'blocked-post',text:'글',visibility:'public'});
      await call(me,'createPost',{postId:'my-post-for-block',text:'글',visibility:'public'});
      const room=(await call(me,'chatOpen',{uid:them.uid})).conversationId;
      await assert.rejects(call(me,'blockUser',{uid:me.uid,blocked:true}),{code:'INVALID_ARGUMENT'});
      await call(me,'blockUser',{uid:them.uid,blocked:true});
      await call(me,'blockUser',{uid:them.uid,blocked:true});
      // 서로의 팔로우가 끊기고 숫자가 맞는다. 제삼자와의 팔로우는 그대로다
      assert.equal(await read(`follows/${me.uid}_${them.uid}`),undefined);
      assert.equal(await read(`follows/${them.uid}_${me.uid}`),undefined);
      const mine=await read(`users/${me.uid}`),theirs=await read(`users/${them.uid}`);
      assert.deepEqual([mine.following_count,mine.follower_count,theirs.following_count,theirs.follower_count],[1,0,0,0]);
      assert.ok(await read(`follows/${me.uid}_${bystander.uid}`));
      assert.equal((await read(`users/${me.uid}/blocks/${them.uid}`)).display_name,'상대Zk');
      assert.deepEqual((await read(`conversations/${room}`)).blocked_by,[me.uid]);
      const ids=async(user,action)=>{const list=[];let offset=0;for(;;){const page=await call(user,action,{offset,seed:5});list.push(...page.posts.map(p=>p.post_id));offset+=page.posts.length;if(!page.hasMore)break;}return list;};
      // 양쪽 모두 상대의 글이 피드·탐색·프로필에 나오지 않는다
      for(const action of ['homeFeed','exploreFeed']){
        assert.ok(!(await ids(me,action)).includes('blocked-post'),`me ${action}`);
        assert.ok(!(await ids(them,action)).includes('my-post-for-block'),`them ${action}`);
      }
      assert.deepEqual((await call(me,'profilePosts',{uid:them.uid})).posts,[]);
      assert.deepEqual((await call(them,'profilePosts',{uid:me.uid})).posts,[]);
      // 내가 차단한 사람의 프로필은 차단 표시와 함께 열리고, 나를 차단한 사람의 프로필은 찾을 수 없다
      assert.equal((await call(me,'profile',{uid:them.uid})).blocked,true);
      await assert.rejects(call(them,'profile',{uid:me.uid}),{code:'NOT_FOUND'});
      assert.equal((await call(me,'profile',{uid:bystander.uid})).blocked,false);
      // 검색과 팔로우 목록에도 나오지 않는다
      assert.ok(!(await call(me,'search',{query:'상대Zk'})).users.some(u=>u.uid===them.uid));
      assert.ok(!(await call(them,'search',{query:'차단자Zk'})).users.some(u=>u.uid===me.uid));
      // 서로 팔로우·응원·댓글·새 대화를 할 수 없다
      for(const [user,peer] of [[me,them],[them,me]]){
        await assert.rejects(call(user,'follow',{uid:peer.uid,following:true}),{code:'PERMISSION_DENIED'});
        await assert.rejects(call(user,'chatOpen',{uid:peer.uid}),{code:'PERMISSION_DENIED'});
      }
      await assert.rejects(call(them,'like',{postId:'my-post-for-block',active:true}),{code:'PERMISSION_DENIED'});
      await assert.rejects(call(them,'comment',{postId:'my-post-for-block',commentId:'blocked-comment',text:'안녕'}),{code:'PERMISSION_DENIED'});
      await assert.rejects(call(me,'comment',{postId:'blocked-post',commentId:'blocked-comment-2',text:'안녕'}),{code:'PERMISSION_DENIED'});
      // 앱은 자기 차단 목록만 읽을 수 있다(규칙은 규칙 시나리오에서 확인한다). 해제하면 다시 보이지만 팔로우는 복구되지 않는다
      await call(me,'blockUser',{uid:them.uid,blocked:false});
      assert.equal(await read(`users/${me.uid}/blocks/${them.uid}`),undefined);
      assert.equal(await read(`users/${them.uid}/blocked_by/${me.uid}`),undefined);
      assert.deepEqual((await read(`conversations/${room}`)).blocked_by,[]);
      assert.equal(await read(`follows/${me.uid}_${them.uid}`),undefined);
      assert.ok((await ids(me,'exploreFeed')).includes('blocked-post'));
      await call(me,'follow',{uid:them.uid,following:true});
      assert.ok(await read(`follows/${me.uid}_${them.uid}`));
      assert.equal((await call(me,'profile',{uid:them.uid})).blocked,false);
    });

    await test('the profile counts visible posts, reports character stats, and lists runs in pages',async()=>{
      const owner=await socialUser('러너Pf'),fan=await socialUser('팬Pf'),other=await socialUser('남Pf');
      await env.withSecurityRulesDisabled(async ctx=>{
        const db=ctx.firestore();
        await setDoc(doc(db,`users/${owner.uid}/character/${owner.uid}`),{uid:owner.uid,pet_name:'달료',stage:'baby',character_type:'duck',exp:12,stat_stamina:30,stat_speed:20,stat_endurance:10,equipped:{back:'mint-glow',hat:'없는-아이템',bogus:'x'}});
        for(let i=0;i<33;i++)await setDoc(doc(db,`runs/pf-run-${i}`),{uid:owner.uid,started_at:Timestamp.fromMillis(1_700_000_000_000+i*3_600_000),distance_km:i+1,duration_sec:600,avg_pace_sec:300});
      });
      for(const [id,visibility] of [['pf-1','public'],['pf-2','public'],['pf-3','followers'],['pf-4','private']])await call(owner,'createPost',{postId:`${id}`,text:'글',visibility});
      await call(owner,'createPost',{postId:'pf-gone',text:'글',visibility:'public'});
      await call(owner,'deletePost',{postId:'pf-gone'});
      await call(fan,'follow',{uid:owner.uid,following:true});
      // 삭제한 글과 비공개 글은 세지 않고, 팔로워 공개 글은 본인과 팔로워에게만 센다
      assert.equal((await call(owner,'profile',{uid:owner.uid})).post_count,3);
      assert.equal((await call(fan,'profile',{uid:owner.uid})).post_count,3);
      const seen=await call(other,'profile',{uid:owner.uid});
      assert.equal(seen.post_count,2);
      // 기록이 들어가면 onRunCreate가 스탯을 더 올리므로 넣어 둔 값 이상인지만 본다
      assert.ok(seen.pet.stat_stamina>=30&&seen.pet.stat_speed>=20&&seen.pet.stat_endurance>=10,JSON.stringify(seen.pet));
      // 입고 있는 아이템은 카탈로그에 있는 것만 내려 준다(홈 화면과 같은 모습으로 보여 주기 위해)
      assert.deepEqual(seen.pet.equipped,{back:'mint-glow'});
      // 말풍선용 최근 기록은 10개, 최신순이고, 나머지는 기록 화면에서 이어서 본다
      assert.equal(seen.recent_runs.length,10);
      assert.equal(seen.recent_runs[0].distance_km,33);
      assert.equal(seen.run_count,33);
      const first=await call(other,'profileRuns',{uid:owner.uid});
      assert.equal(first.runs.length,30);
      assert.equal(first.hasMore,true);
      assert.equal(first.runs[0].distance_km,33);
      const second=await call(other,'profileRuns',{uid:owner.uid,afterMs:first.runs.at(-1).startedAtMs});
      assert.deepEqual(second.runs.map(run=>run.distance_km),[3,2,1]);
      assert.equal(second.hasMore,false);
      await assert.rejects(call(other,'profileRuns',{uid:owner.uid,afterMs:'어제'}),{code:'INVALID_ARGUMENT'});
      // 차단하면 기록도 보이지 않는다
      await call(owner,'blockUser',{uid:other.uid,blocked:true});
      assert.deepEqual((await call(other,'profileRuns',{uid:owner.uid})).runs,[]);
      assert.deepEqual((await call(owner,'profileRuns',{uid:other.uid})).runs,[]);
    });

    await test('private runs and follower lists are hidden from others, not from the owner, and each setting changes on its own',async()=>{
      const owner=await socialUser('주인Pv'),viewer=await socialUser('손님Pv'),friend=await socialUser('친구Pv');
      await env.withSecurityRulesDisabled(async ctx=>{
        for(let i=0;i<3;i++)await setDoc(doc(ctx.firestore(),`runs/pv-run-${i}`),{uid:owner.uid,started_at:Timestamp.fromMillis(1_700_000_000_000+i*3_600_000),distance_km:i+1,duration_sec:600,avg_pace_sec:300});
      });
      await call(friend,'follow',{uid:owner.uid,following:true});
      // 처음에는 모두 공개다
      let seen=await call(viewer,'profile',{uid:owner.uid});
      assert.equal(seen.runs_hidden,false);assert.equal(seen.connections_hidden,false);
      assert.equal(seen.run_count,3);
      // 다른 사람에게는 설정 값을 내려 주지 않는다(없는 값은 null로 온다)
      assert.ok(!seen.privacy);
      assert.deepEqual((await call(owner,'profile',{uid:owner.uid})).privacy,{runs_public:true,connections_public:true});
      assert.equal((await call(viewer,'connections',{uid:owner.uid,kind:'followers'})).users.length,1);
      // 러닝 기록만 비공개로 바꾸면 팔로워 목록은 그대로 공개다
      assert.deepEqual(await call(owner,'setPrivacy',{runsPublic:false}),{runs_public:false,connections_public:true});
      seen=await call(viewer,'profile',{uid:owner.uid});
      assert.equal(seen.runs_hidden,true);assert.equal(seen.connections_hidden,false);
      assert.equal(seen.run_count,null);assert.deepEqual(seen.recent_runs,[]);
      const hiddenRuns=await call(viewer,'profileRuns',{uid:owner.uid});
      assert.deepEqual([hiddenRuns.runs,hiddenRuns.hidden],[[],true]);
      assert.equal((await call(viewer,'connections',{uid:owner.uid,kind:'followers'})).users.length,1);
      // 본인에게는 계속 다 보이고, 서로 팔로우한 사람이라도 비공개는 비공개다
      const mine=await call(owner,'profile',{uid:owner.uid});
      assert.equal(mine.run_count,3);assert.equal(mine.recent_runs.length,3);assert.equal(mine.runs_hidden,false);
      assert.equal((await call(owner,'profileRuns',{uid:owner.uid})).runs.length,3);
      assert.equal((await call(friend,'profile',{uid:owner.uid})).runs_hidden,true);
      // 팔로워·팔로잉 목록을 비공개로 바꾸면 숫자는 보이되 목록은 비어 있고 숨겼다고 알려 준다
      assert.deepEqual(await call(owner,'setPrivacy',{connectionsPublic:false}),{runs_public:false,connections_public:false});
      seen=await call(viewer,'profile',{uid:owner.uid});
      assert.equal(seen.connections_hidden,true);assert.equal(seen.profile.follower_count,1);
      const list=await call(viewer,'connections',{uid:owner.uid,kind:'followers'});
      assert.deepEqual([list.users,list.hidden],[[],true]);
      assert.equal((await call(owner,'connections',{uid:owner.uid,kind:'followers'})).users.length,1);
      // 다시 공개하면 원래대로 보인다
      await call(owner,'setPrivacy',{runsPublic:true,connectionsPublic:true});
      seen=await call(viewer,'profile',{uid:owner.uid});
      assert.deepEqual([seen.runs_hidden,seen.connections_hidden,seen.run_count],[false,false,3]);
      // 잘못된 요청은 거절하고 설정을 바꾸지 않는다
      await assert.rejects(call(owner,'setPrivacy',{}),{code:'INVALID_ARGUMENT'});
      await assert.rejects(call(owner,'setPrivacy',{runsPublic:'no'}),{code:'INVALID_ARGUMENT'});
      assert.deepEqual((await read(`users/${owner.uid}`)).privacy,{runs_public:true,connections_public:true});
    });

    await test('reports keep one record per reporter and target, with a snapshot for review, and never for your own content',async()=>{
      const author=await socialUser('글쓴이Rp'),reporter=await socialUser('신고자Rp');
      await call(author,'createPost',{postId:'report-post',text:'광고 글',visibility:'public'});
      await call(author,'comment',{postId:'report-post',commentId:'report-comment',text:'광고 댓글'});
      await call(reporter,'report',{targetType:'post',targetId:'report-post',reason:'spam',detail:'광고예요'});
      const again=await call(reporter,'report',{targetType:'post',targetId:'report-post',reason:'abuse'});
      assert.equal(again.duplicate,true);
      const saved=await read(`reports/${reporter.uid}_post_report-post`);
      assert.deepEqual([saved.target_uid,saved.reason,saved.detail,saved.snapshot.text,saved.status],[author.uid,'spam','광고예요','광고 글','open']);
      await call(reporter,'report',{targetType:'comment',targetId:'report-comment',postId:'report-post',reason:'abuse'});
      assert.equal((await read(`reports/${reporter.uid}_comment_report-comment`)).snapshot.text,'광고 댓글');
      await call(reporter,'report',{targetType:'user',targetId:author.uid,reason:'fraud'});
      assert.equal((await read(`reports/${reporter.uid}_user_${author.uid}`)).snapshot.display_name,'글쓴이Rp');
      const room=(await call(reporter,'chatOpen',{uid:author.uid})).conversationId;
      await call(author,'chatSend',{conversationId:room,messageId:'rp-1',text:'이상한 메시지'});
      await call(reporter,'report',{targetType:'chat',targetId:room,reason:'abuse'});
      const chatReport=await read(`reports/${reporter.uid}_chat_${room}`);
      assert.equal(chatReport.target_uid,author.uid);assert.equal(chatReport.snapshot.messages[0].text,'이상한 메시지');
      // 내 것은 신고할 수 없고, 이유·대상이 이상하거나 볼 수 없는 글이면 거절한다
      await assert.rejects(call(author,'report',{targetType:'post',targetId:'report-post',reason:'spam'}),{code:'INVALID_ARGUMENT'});
      await assert.rejects(call(reporter,'report',{targetType:'post',targetId:'report-post',reason:'boring'}),{code:'INVALID_ARGUMENT'});
      await assert.rejects(call(reporter,'report',{targetType:'planet',targetId:'x',reason:'spam'}),{code:'INVALID_ARGUMENT'});
      await call(author,'createPost',{postId:'report-private',text:'나만',visibility:'private'});
      await assert.rejects(call(reporter,'report',{targetType:'post',targetId:'report-private',reason:'spam'}),{code:'NOT_FOUND'});
    });
    await test('deleting an account removes everything the runner made, fixes counts elsewhere, and keeps chat messages under a generic name',async()=>{
      const leaving=await socialUser('떠날러너'),friend=await socialUser('남은친구');
      await env.withSecurityRulesDisabled(async ctx=>{
        await setDoc(doc(ctx.firestore(),`users/${leaving.uid}/character/${leaving.uid}`),{uid:leaving.uid,pet_name:'달료',stage:'egg',character_type:'duck',exp:0});
        await setDoc(doc(ctx.firestore(),'runs/leaving-run'),{uid:leaving.uid,started_at:Timestamp.now(),distance_km:3,duration_sec:900,avg_pace_sec:300});
        await setDoc(doc(ctx.firestore(),`parks/del-park/weeks/2026-11-23/runners/${leaving.uid}`),{uid:leaving.uid,display_name:'떠날러너',distance_km:3});
      });
      // 떠날 러너가 만든 것들
      await call(leaving,'createPost',{postId:'leaving-post',text:'내 글',visibility:'public'});
      await call(friend,'comment',{postId:'leaving-post',commentId:'on-leaving-post',text:'친구 댓글'});
      await call(friend,'bookmark',{postId:'leaving-post',active:true});
      await call(friend,'createPost',{postId:'friend-post',text:'친구 글',visibility:'public'});
      await call(leaving,'comment',{postId:'friend-post',commentId:'leaving-comment',text:'떠날 댓글'});
      await call(friend,'comment',{postId:'friend-post',commentId:'reply-to-leaving',text:'답글',parentId:'leaving-comment'});
      await call(friend,'comment',{postId:'friend-post',commentId:'friend-own',text:'남을 댓글'});
      await call(leaving,'like',{postId:'friend-post',active:true});
      await call(leaving,'share',{postId:'friend-post'});
      await call(leaving,'follow',{uid:friend.uid,following:true});
      await call(friend,'follow',{uid:leaving.uid,following:true});
      const room=(await call(leaving,'chatOpen',{uid:friend.uid})).conversationId;
      await call(leaving,'chatSend',{conversationId:room,messageId:'del-1',text:'안녕'});
      const before=await read('posts/friend-post');
      assert.deepEqual([before.comment_count,before.like_count,before.share_count],[3,1,1]);
      assert.equal((await read(`users/${friend.uid}`)).follower_count,1);

      assert.deepEqual(await call(leaving,null,{},'deleteAccount'),{deleted:true});

      // 내 것은 모두 사라진다
      for(const path of [`users/${leaving.uid}`,`users/${leaving.uid}/character/${leaving.uid}`,'posts/leaving-post','posts/leaving-post/comments/on-leaving-post',`bookmarks/${friend.uid}_leaving-post`,'runs/leaving-run',`parks/del-park/weeks/2026-11-23/runners/${leaving.uid}`,'posts/friend-post/comments/leaving-comment','posts/friend-post/comments/reply-to-leaving',`posts/friend-post/likes/${leaving.uid}`,`posts/friend-post/shares/${leaving.uid}`,`follows/${leaving.uid}_${friend.uid}`,`follows/${friend.uid}_${leaving.uid}`])
        assert.equal(await read(path),undefined,path);
      // 남의 글 숫자와 상대의 팔로우 숫자는 맞춰진다
      const after=await read('posts/friend-post');
      assert.deepEqual([after.comment_count,after.like_count,after.share_count],[1,0,0]);
      assert.ok(await read('posts/friend-post/comments/friend-own'));
      const friendDoc=await read(`users/${friend.uid}`);
      assert.deepEqual([friendDoc.follower_count,friendDoc.following_count],[0,0]);
      // 친구에게 보냈던 알림(팔로우·응원·댓글)도 지운다
      const notes=[];
      await env.withSecurityRulesDisabled(async ctx=>{(await getDocs(collection(ctx.firestore(),`users/${friend.uid}/notifications`))).forEach(d=>notes.push(d.data()));});
      assert.equal(notes.some(n=>n.actor_uid===leaving.uid),false);
      // 채팅 메시지는 남고 이름만 바뀌며, 더 보낼 수 없다
      const chat=await read(`conversations/${room}`);
      assert.deepEqual([chat.profiles[leaving.uid].display_name,chat.profiles[leaving.uid].profile_image],['탈퇴한 러너',null]);
      assert.deepEqual(chat.deleted_members,[leaving.uid]);
      assert.equal((await read(`conversations/${room}/messages/del-1`)).text,'안녕');
      await assert.rejects(call(friend,'chatSend',{conversationId:room,messageId:'del-2',text:'어디 갔어?'}),{code:'FAILED_PRECONDITION'});
      // 로그인 계정도 지워진다
      const lookup=await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:lookup?key=fake-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:leaving.token})})).json();
      assert.ok(lookup.error||!(lookup.users||[]).length,JSON.stringify(lookup));
    });

    console.log(`${passed} backend integration scenarios passed`);
  } finally {await env.cleanup();}
})().catch(error=>{console.error(error);process.exitCode=1;});




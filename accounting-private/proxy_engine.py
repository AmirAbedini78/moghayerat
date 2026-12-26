"""Per-request authenticated local sing-box bridge. Fixed HTTPS destinations only."""
import base64
import ctypes
import http.client
import ipaddress
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import struct
import subprocess
import tempfile
import time
import uuid
from urllib.parse import urlsplit, parse_qs, unquote

BINARY=Path(__file__).with_name('sing-box')
HOSTS={'api.groq.com','generativelanguage.googleapis.com','api.x.ai'}

def b64(value):
    value=unquote(value)
    return base64.urlsafe_b64decode(value+'='*((-len(value))%4)).decode('utf-8')

def outbound(uri):
    p=urlsplit(uri);q=parse_qs(p.query)
    if p.scheme=='ss':
        if not p.hostname or not p.username or q.get('plugin'):raise ValueError('unsupported_ss_profile')
        auth=unquote(p.username)
        if p.password is not None:auth+=':'+unquote(p.password)
        elif ':' not in auth:auth=b64(auth)
        method,password=auth.split(':',1)
        allowed={'2022-blake3-aes-128-gcm','2022-blake3-aes-256-gcm','2022-blake3-chacha20-poly1305','aes-128-gcm','aes-256-gcm','chacha20-ietf-poly1305'}
        if method not in allowed:raise ValueError('unsupported_ss_cipher')
        return {'type':'shadowsocks','tag':'proxy','server':p.hostname,'server_port':p.port or 443,'method':method,'password':password,'network':'tcp'}
    if p.scheme=='vmess':
        a=json.loads(b64(uri[8:]));uuid.UUID(a['id'])
        if str(a.get('aid','0'))!='0':raise ValueError('legacy_vmess_not_supported')
        o={'type':'vmess','tag':'proxy','server':a['add'],'server_port':int(a['port']),'uuid':a['id'],'security':a.get('scy') or 'auto','alter_id':0,'network':'tcp'}
        if a.get('tls')=='tls':o['tls']={'enabled':True,'server_name':a.get('sni') or a.get('host') or a['add']}
        if str(a.get('insecure','')).lower() not in ('','0','false'):raise ValueError('insecure_tls_not_supported')
        net=a.get('net','tcp');path=a.get('path') or '/';host=a.get('host') or ''
    elif p.scheme=='vless':
        uid=unquote(p.username or '');uuid.UUID(uid)
        o={'type':'vless','tag':'proxy','server':p.hostname,'server_port':p.port or 443,'uuid':uid,'network':'tcp'}
        security=q.get('security',[''])[0];net=q.get('type',['tcp'])[0];path=q.get('path',['/'])[0];host=q.get('host',[''])[0]
        if q.get('allowInsecure',['0'])[0] not in ('','0','false'):raise ValueError('insecure_tls_not_supported')
        if security in ('tls','reality'):
            tls={'enabled':True,'server_name':q.get('sni',[p.hostname])[0]}
            fp=q.get('fp',[''])[0]
            if fp:tls['utls']={'enabled':True,'fingerprint':fp}
            if security=='reality':tls['reality']={'enabled':True,'public_key':q.get('pbk',[''])[0],'short_id':q.get('sid',[''])[0]}
            o['tls']=tls
        elif security not in ('','none'):raise ValueError('unsupported_security')
        if q.get('flow',[''])[0]:o['flow']=q['flow'][0]
    else:raise ValueError('unsupported_protocol')
    if net=='ws':o['transport']={'type':'ws','path':path,'headers':{'Host':host} if host else {}}
    elif net=='grpc':o['transport']={'type':'grpc','service_name':q.get('serviceName',[''])[0] if p.scheme=='vless' else path}
    elif net not in ('tcp','raw'):raise ValueError('unsupported_transport')
    return o

def public_ip(host,port):
    answers=socket.getaddrinfo(host,port,type=socket.SOCK_STREAM)
    if not answers or any(not ipaddress.ip_address(a[4][0]).is_global for a in answers):raise ValueError('public_server_required')
    return answers[0][4][0]

def parent_guard():
    # Prevent an orphan bridge when PHP terminates a timed-out worker.
    ctypes.CDLL(None).prctl(1,signal.SIGKILL)
    if os.getppid()==1:os._exit(1)

def request(data):
    from vless_transport import exact,TLSChannel,MAX_RESPONSE
    target=urlsplit(data['url'])
    if target.scheme!='https' or target.hostname not in HOSTS or target.port not in (None,443) or target.username:raise ValueError('target_not_allowed')
    if data.get('method') not in ('GET','POST'):raise ValueError('method_not_allowed')
    if not BINARY.is_file() or not os.access(BINARY,os.X_OK):raise ValueError('protocol_engine_missing')
    o=outbound(data['profile']);host=o['server'];port=o['server_port']
    if not isinstance(host,str) or not 1<=port<=65535:raise ValueError('invalid_server')
    o['server']=public_ip(host,port)
    if 'tls' in o and not o['tls'].get('server_name'):o['tls']['server_name']=host
    probe=socket.socket();probe.bind(('127.0.0.1',0));local_port=probe.getsockname()[1];probe.close()
    username=secrets.token_hex(12);password=secrets.token_hex(24)
    config={'log':{'disabled':True},'inbounds':[{'type':'socks','listen':'127.0.0.1','listen_port':local_port,'users':[{'username':username,'password':password}]}],'outbounds':[o], 'route':{'rules':[{'domain':sorted(HOSTS),'action':'route','outbound':'proxy'},{'action':'reject'}]}}
    with tempfile.TemporaryDirectory(prefix='bcsrp-') as temp:
        path=Path(temp)/'config.json';path.write_text(json.dumps(config));path.chmod(0o600)
        process=subprocess.Popen([str(BINARY),'run','-c',str(path)],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,preexec_fn=parent_guard)
        sock=None
        try:
            until=time.monotonic()+3
            while time.monotonic()<until:
                if process.poll() is not None:raise ValueError('protocol_engine_start_failed')
                try:sock=socket.create_connection(('127.0.0.1',local_port),.2);break
                except OSError:time.sleep(.04)
            if sock is None:raise ValueError('protocol_engine_start_timeout')
            timeout=data.get('timeout',12)
            if not isinstance(timeout,int) or timeout<5 or timeout>120: timeout=12
            sock.settimeout(timeout);sock.sendall(b'\x05\x01\x02')
            if exact(sock,2)!=b'\x05\x02':raise ValueError('socks_auth_required')
            u=username.encode();pw=password.encode();sock.sendall(b'\x01'+bytes([len(u)])+u+bytes([len(pw)])+pw)
            if exact(sock,2)!=b'\x01\x00':raise ValueError('socks_auth_failed')
            h=target.hostname.encode();sock.sendall(b'\x05\x01\x00\x03'+bytes([len(h)])+h+struct.pack('!H',443))
            reply=exact(sock,4)
            if reply[1]:raise ValueError('proxy_destination_failed')
            size={1:4,4:16}.get(reply[3]);size=size if size is not None else exact(sock,1)[0];exact(sock,size+2)
            inner=TLSChannel(sock,target.hostname);body=data.get('body','').encode()
            headers={'Host':target.hostname,'Connection':'close','Accept-Encoding':'identity','Content-Length':str(len(body))}
            for raw in data.get('headers',[]):
                key,sep,value=raw.partition(':')
                if not sep or key.lower() not in ('authorization','x-goog-api-key','content-type') or '\r' in raw or '\n' in raw:raise ValueError('header_not_allowed')
                headers[key]=value.strip()
            path=target.path or '/'
            if target.query:path+='?'+target.query
            packet=data['method']+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in headers.items())+'\r\n'
            limit=data.get('max_response',MAX_RESPONSE)
            if not isinstance(limit,int) or limit<1024 or limit>2000000: limit=MAX_RESPONSE
            inner.sendall(packet.encode('ascii')+body);response=http.client.HTTPResponse(inner);response.begin();content=response.read(limit+1)
            if len(content)>limit:raise ValueError('response_too_large')
            return {'http_code':response.status,'body':content.decode()}
        finally:
            if sock:sock.close()
            process.terminate()
            try:process.wait(timeout=1)
            except subprocess.TimeoutExpired:process.kill();process.wait()


def runtime_status():
    if not BINARY.is_file() or not os.access(BINARY,os.X_OK):
        return {'available':False,'reason':'protocol_engine_missing'}
    config={'log':{'disabled':True},'outbounds':[{'type':'direct'}]}
    with tempfile.TemporaryDirectory(prefix='bcsrp-check-') as temp:
        path=Path(temp)/'check.json';path.write_text(json.dumps(config));path.chmod(0o600)
        try:
            process=subprocess.Popen([str(BINARY),'run','-c',str(path)],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,preexec_fn=parent_guard)
            try:
                _,error=process.communicate(timeout=.4)
                reason='network_monitor_unavailable' if b'netlink' in error else 'protocol_engine_start_failed'
                return {'available':False,'reason':reason}
            except subprocess.TimeoutExpired:
                process.terminate()
                try:process.communicate(timeout=1)
                except subprocess.TimeoutExpired:process.kill();process.communicate()
                return {'available':True,'reason':'startup_passed'}
        except OSError:
            return {'available':False,'reason':'protocol_engine_execution_denied'}

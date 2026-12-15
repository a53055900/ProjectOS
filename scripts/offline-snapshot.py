"""Stopped ProjectOS only. Copy the entire data directory, including nested workspaces, and verify it."""
import argparse, pathlib, os, hashlib, json, sqlite3, shutil

def evidence(root):
    result={}
    for p in sorted(root.rglob('*')):
        if p.is_symlink(): raise ValueError(f'不支持符号链接：{p}')
        if p.is_dir():continue
        if not p.is_file():raise ValueError(f'不是常规文件：{p}')
        key=p.relative_to(root).as_posix()
        if key.endswith(('.db-wal','.db-shm','.db-journal')):
            if not p.with_name(p.name.rsplit('-',1)[0]).is_file():raise ValueError('无法确认日志文件对应的数据库：'+key)
            if not key.endswith('-shm') and p.stat().st_size:raise ValueError('发现未合并的数据库日志，请先正常停止服务：'+key)
            continue
        h=hashlib.sha256()
        with p.open('rb') as f:
            for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
        result[key]=h.hexdigest()
    return result

def verify(root):
    def db(p):return sqlite3.connect(p.as_uri()+'?mode=ro&immutable=1',uri=True)
    reg=root/'workspaces-registry.db'
    if not (root/'auth.db').is_file() or not reg.is_file():raise ValueError('数据目录缺少账号库或工作区注册表')
    with db(reg) as c: rows=c.execute('select dbFile,filesDir from workspaces').fetchall()
    for row in rows:
        for i,v in enumerate(row):
            p=(root/v).resolve()
            if root not in p.parents or not (p.is_dir() if i else p.is_file()):raise ValueError('工作区数据缺失或位于外部：'+v)
    for p in root.rglob('*.db'):
        with db(p) as c:
            if c.execute('PRAGMA integrity_check').fetchall()!=[('ok',)]:raise ValueError('数据库检查未通过：'+str(p))
    return len(rows)

def copy_offline(src,dest):
    src=src.resolve();dest=dest.resolve()
    if dest.exists() or src in dest.parents:raise ValueError('请选择源目录之外尚不存在的新目录')
    before=evidence(src);count=verify(src)
    temp=dest.with_name(dest.name+'.partial')
    os.umask(0o077)
    shutil.copytree(src,temp,ignore=shutil.ignore_patterns('*.db-wal','*.db-shm','*.db-journal'))
    if verify(temp)!=count or evidence(temp)!=before or evidence(src)!=before:raise ValueError('复制期间源数据变化或副本不一致，未发布')
    if dest.exists():raise ValueError('目标已存在')
    temp.rename(dest)
    print(json.dumps({'workspaces':count,'files':len(before),'digest':hashlib.sha256(json.dumps(before,sort_keys=True).encode()).hexdigest()}))
if __name__=='__main__':
    a=argparse.ArgumentParser(description='只用于停服后的完整数据目录；备份与恢复都使用新的目标目录。')
    a.add_argument('source',type=pathlib.Path);a.add_argument('destination',type=pathlib.Path);a.add_argument('--stopped',action='store_true',required=True,help='已确认停写并退出服务')
    opt=a.parse_args();copy_offline(opt.source,opt.destination)

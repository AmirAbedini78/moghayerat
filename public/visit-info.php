<?php
declare(strict_types=1);
// IP ranges are sorted, fixed-width records (inclusive start, end and country).
function visitCountry(string $ip, string $private): string {
    if (!filter_var($ip,FILTER_VALIDATE_IP,FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return '';
    $key = inet_pton($ip);
    $size = strlen($key);
    $width = 2*$size+2;
    $file = @fopen($private.'/usage-geo-'.($size===4?'4':'6').'.bin','rb');
    if (!$file) return '';
    try {
        $low=0; $high=intdiv(fstat($file)['size'],$width)-1;
        while ($low <= $high) {
            $mid=intdiv($low+$high,2);
            fseek($file,$mid*$width);
            $record=fread($file,$width);
            if (strlen($record)!==$width) break;
            if (strcmp($key,substr($record,0,$size))<0) $high=$mid-1;
            elseif (strcmp($key,substr($record,$size,$size))>0) $low=$mid+1;
            else return substr($record,-2);
        }
        return '';
    } finally { fclose($file); }
}
function visitBrowser(string $ua): string {
    foreach (['Edge'=>'Edg(?:A|iOS)?','Opera'=>'OPR','Firefox'=>'Firefox|FxiOS','Chrome'=>'Chrome|CriOS','Safari'=>'Version'] as $name=>$pattern)
        if (preg_match('~(?:'.$pattern.')/([0-9]+)~i',$ua,$m)) return $name.' '.$m[1];
    return '';
}
